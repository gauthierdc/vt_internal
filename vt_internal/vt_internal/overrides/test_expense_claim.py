# Copyright (c) 2026, Verre & Transparence and contributors
# BE-12 : attestation sur l'honneur, sans site Frappe.

import importlib.util
import sys
import types
import unittest
from pathlib import Path

ATTESTATION = "custom_attestation_sur_lhonneur_de_note_de_frais"
SINGULAR = "Cannot submit the expense claim: a receipt is missing for row {0}."
PLURAL = "Cannot submit the expense claim: receipts are missing for rows {0}."

_HRMS_MODULES = (
	"hrms.hr.doctype.expense_claim.expense_claim",
	"hrms.hr.doctype.expense.expense",
)


class _ValidationError(Exception):
	pass


class _Row:
	def __init__(self, idx, expense=None, expense_type="Carburant"):
		self.idx = idx
		self.expense = expense
		self.expense_type = expense_type


class _Claim:
	def __init__(self, rows):
		self.rows = rows

	def get(self, fieldname):
		if fieldname == "expenses":
			return self.rows
		return None


def _make_frappe(expenses):
	mod = types.ModuleType("frappe")
	mod.ValidationError = _ValidationError
	mod.calls = []

	def throw(msg, exc=None):
		raise (exc or Exception)(msg)

	def _(message):
		return message

	def get_value(doctype, name, fieldname, *args, **kwargs):
		mod.calls.append((doctype, name, fieldname))
		if doctype != "Expense" or name not in expenses:
			return None
		return expenses[name]

	mod.throw = throw
	mod._ = _
	mod.db = types.SimpleNamespace(get_value=get_value)
	return mod


def _load(expenses, is_receipt_required=None):
	"""Charge l'override avec le hrms simulé : 3.16.3 ou develop."""
	frappe_mod = _make_frappe(expenses)
	claim_module = types.ModuleType("hrms.hr.doctype.expense_claim.expense_claim")

	class ExpenseClaim:
		pass

	claim_module.ExpenseClaim = ExpenseClaim
	expense_module = types.ModuleType("hrms.hr.doctype.expense.expense")
	if is_receipt_required is not None:
		expense_module.is_receipt_required = is_receipt_required

	previous = {"frappe": sys.modules.get("frappe")}
	previous.update({name: sys.modules.get(name) for name in _HRMS_MODULES})
	sys.modules["frappe"] = frappe_mod
	sys.modules["hrms.hr.doctype.expense_claim.expense_claim"] = claim_module
	sys.modules["hrms.hr.doctype.expense.expense"] = expense_module
	try:
		path = Path(__file__).with_name("expense_claim.py")
		spec = importlib.util.spec_from_file_location("vt_expense_claim_under_test", path)
		module = importlib.util.module_from_spec(spec)
		spec.loader.exec_module(module)
		return module, frappe_mod
	finally:
		for name, previous_mod in previous.items():
			if previous_mod is None:
				sys.modules.pop(name, None)
			else:
				sys.modules[name] = previous_mod


def _validate(expenses, rows, is_receipt_required=None):
	module, frappe_mod = _load(expenses, is_receipt_required)
	module.VTExpenseClaim.validate_expense_receipts(_Claim(rows))
	return module, frappe_mod


class TestExpenseClaimAttestationHrms316(unittest.TestCase):
	"""hrms 3.16.3 : pas de is_receipt_required, contrôle inconditionnel."""

	def test_override_subclasses_expense_claim_and_requires_every_type(self):
		module, _frappe_mod = _load({})
		self.assertTrue(issubclass(module.VTExpenseClaim, module.ExpenseClaim))
		self.assertTrue(module.is_receipt_required("Carburant"))
		self.assertTrue(module.is_receipt_required(None))

	def test_attestation_without_receipt_passes(self):
		# DE/06873 : Uber One, attestation cochée, justificatif vide.
		_validate(
			{"DE/06873": ("", 1)},
			[_Row(1, "DE/06873", "Abonnement")],
		)

	def test_receipt_without_attestation_passes(self):
		_validate(
			{"DE/00001": ("/private/files/ticket.pdf", 0)},
			[_Row(1, "DE/00001")],
		)

	def test_missing_receipt_and_attestation_keeps_hrms_error(self):
		with self.assertRaises(_ValidationError) as caught:
			_validate({"DE/00002": (None, 0)}, [_Row(4, "DE/00002")])
		self.assertEqual(str(caught.exception), SINGULAR.format("4"))

	def test_several_missing_lines_keep_plural_hrms_error(self):
		with self.assertRaises(_ValidationError) as caught:
			_validate(
				{"DE/00002": ("", 0), "DE/00003": (None, None)},
				[_Row(2, "DE/00002"), _Row(5, "DE/00003")],
			)
		self.assertEqual(str(caught.exception), PLURAL.format("2, 5"))

	def test_only_unjustified_lines_are_reported(self):
		with self.assertRaises(_ValidationError) as caught:
			_validate(
				{
					"DE/06873": ("", 1),
					"DE/00002": (None, 0),
					"DE/00001": ("/files/ticket.pdf", 0),
				},
				[
					_Row(1, "DE/06873"),
					_Row(2, "DE/00002"),
					_Row(3, "DE/00001"),
					_Row(4, None),
				],
			)
		self.assertEqual(str(caught.exception), SINGULAR.format("2"))

	def test_deleted_expense_is_unjustified(self):
		with self.assertRaises(_ValidationError) as caught:
			_validate({}, [_Row(1, "DE/GONE")])
		self.assertEqual(str(caught.exception), SINGULAR.format("1"))

	def test_no_lines_and_unlinked_lines_pass(self):
		_validate({}, None)
		_validate({}, [])
		module, frappe_mod = _validate({}, [_Row(1, ""), _Row(2, None)])
		self.assertEqual(frappe_mod.calls, [])
		self.assertIn("validate_expense_receipts", module.VTExpenseClaim.__dict__)


class TestExpenseClaimReceiptRequired(unittest.TestCase):
	"""hrms develop (dd12a895) : receipt_required par type de note de frais."""

	def test_type_that_does_not_require_a_receipt_passes(self):
		seen = []

		def is_receipt_required(expense_type):
			seen.append(expense_type)
			return False

		_validate(
			{"DE/00004": (None, 0)},
			[_Row(1, "DE/00004", "Uber One")],
			is_receipt_required,
		)
		self.assertEqual(seen, ["Uber One"])

	def test_type_that_requires_a_receipt_keeps_hrms_error(self):
		def is_receipt_required(expense_type):
			self.assertEqual(expense_type, "Carburant")
			return True

		with self.assertRaises(_ValidationError) as caught:
			_validate(
				{"DE/00002": ("", 0)},
				[_Row(3, "DE/00002", "Carburant")],
				is_receipt_required,
			)
		self.assertEqual(str(caught.exception), SINGULAR.format("3"))

	def test_attestation_passes_even_when_the_type_requires_a_receipt(self):
		def is_receipt_required(expense_type):
			raise AssertionError(expense_type)

		_validate(
			{"DE/06873": (None, 1)},
			[_Row(1, "DE/06873", "Abonnement")],
			is_receipt_required,
		)

	def test_receipt_passes_without_consulting_the_type(self):
		def is_receipt_required(expense_type):
			raise AssertionError(expense_type)

		module, frappe_mod = _validate(
			{"DE/00001": ("/files/ticket.pdf", 0)},
			[_Row(1, "DE/00001", "Carburant")],
			is_receipt_required,
		)
		self.assertIs(module.is_receipt_required, is_receipt_required)
		self.assertEqual(
			frappe_mod.calls,
			[("Expense", "DE/00001", ["receipt", ATTESTATION])],
		)


class TestExpenseClaimHook(unittest.TestCase):
	def test_hooks_override_expense_claim_class(self):
		hooks = Path(__file__).resolve().parents[2].joinpath("hooks.py").read_text()
		self.assertIn(
			'"Expense Claim": "vt_internal.vt_internal.overrides.expense_claim.VTExpenseClaim"',
			hooks,
		)


COMPANY_MISMATCH = "Employee {0} does not belong to company: {1}"
NOT_ALLOWED = "You are not allowed to create or modify an Expense Claim for Employee {0}"
VS = "Vitrerie Stéphanoise"
EDC = "EDC SARL"
SFML = "SFML"
EMPLOYEE = "Solène Bresselle"


class _MismatchError(_ValidationError):
	pass


class _PermissionError(Exception):
	pass


def _company_claim(module, employee=EMPLOYEE, company=EDC):
	claim = module.VTExpenseClaim.__new__(module.VTExpenseClaim)
	claim.employee = employee
	claim.company = company
	claim.flags = types.SimpleNamespace(ignore_permissions=False, ignore_employee_scope=False)
	claim.is_new = lambda: False
	return claim


def _make_company_frappe(
	employee_company=VS,
	custom_companies=None,
	fieldtype="Table MultiSelect",
	child_doctype="Employee Company",
	user_id="solene@example.com",
	session_user="solene@example.com",
	can_claim_for_others=False,
):
	mod = types.ModuleType("frappe")
	mod.ValidationError = _ValidationError
	mod.PermissionError = _PermissionError
	mod.session = types.SimpleNamespace(user=session_user)
	mod.custom_companies = custom_companies
	mod.fieldtype = fieldtype
	mod.child_doctype = child_doctype
	mod.employee_company = employee_company
	mod.user_id = user_id
	mod.can_claim_for_others = can_claim_for_others

	def throw(msg, exc=None):
		raise (exc or Exception)(msg)

	def _(message):
		return message

	def get_value(doctype, name, fieldname, *args, **kwargs):
		if doctype != "Employee" or name != EMPLOYEE:
			return None
		if fieldname == "company":
			return employee_company
		if fieldname == ["company", "user_id"]:
			return (employee_company, user_id)
		if fieldname == CUSTOM_COMPANIES:
			if fieldtype in ("Table", "Table MultiSelect"):
				return None
			return custom_companies
		return None

	def get_meta(doctype):
		if doctype != "Employee" or fieldtype is None:
			return None

		class _Meta:
			def get_field(self, fieldname):
				if fieldname != CUSTOM_COMPANIES:
					return None
				return types.SimpleNamespace(fieldtype=fieldtype, options=child_doctype)

		return _Meta()

	def get_all(doctype, filters=None, fields=None):
		if fieldtype not in ("Table", "Table MultiSelect") or doctype != child_doctype:
			return []
		rows = custom_companies or []
		normalized = []
		for row in rows:
			if isinstance(row, str):
				normalized.append({"company": row})
			else:
				normalized.append(row)
		return normalized

	def get_doc(doctype, name):
		if doctype != "Employee" or name != EMPLOYEE:
			raise KeyError(name)
		return types.SimpleNamespace(
			company=employee_company,
			custom_companies=custom_companies,
			get=lambda fieldname, default=None: {
				"company": employee_company,
				CUSTOM_COMPANIES: custom_companies,
			}.get(fieldname, default),
		)

	mod.throw = throw
	mod._ = _
	mod.get_meta = get_meta
	mod.get_all = get_all
	mod.get_doc = get_doc
	mod.db = types.SimpleNamespace(get_value=get_value)
	return mod


def _load_company_claim(**kwargs):
	frappe_mod = _make_company_frappe(**kwargs)
	claim_module = types.ModuleType("hrms.hr.doctype.expense_claim.expense_claim")

	class ExpenseClaim:
		def validate_employee_scope(self):
			"""Contrôle hrms 3.16.3 : Employee.company doit égaler la société de la note."""
			if not self.employee:
				return

			employee_company, employee_user = frappe_mod.db.get_value(
				"Employee", self.employee, ["company", "user_id"]
			)
			if not self.company:
				self.company = employee_company
			elif self.company != employee_company:
				frappe_mod.throw(
					COMPANY_MISMATCH.format(self.employee, self.company),
					exc=_MismatchError,
				)

			if self.flags.ignore_permissions:
				return

			if employee_user != frappe_mod.session.user and not frappe_mod.can_claim_for_others:
				frappe_mod.throw(
					NOT_ALLOWED.format(self.employee),
					frappe_mod.PermissionError,
				)

	claim_module.ExpenseClaim = ExpenseClaim
	expense_module = types.ModuleType("hrms.hr.doctype.expense.expense")

	previous = {"frappe": sys.modules.get("frappe")}
	previous.update({name: sys.modules.get(name) for name in _HRMS_MODULES})
	sys.modules["frappe"] = frappe_mod
	sys.modules["hrms.hr.doctype.expense_claim.expense_claim"] = claim_module
	sys.modules["hrms.hr.doctype.expense.expense"] = expense_module
	try:
		path = Path(__file__).with_name("expense_claim.py")
		spec = importlib.util.spec_from_file_location("vt_expense_claim_company_under_test", path)
		module = importlib.util.module_from_spec(spec)
		spec.loader.exec_module(module)
		return module, frappe_mod
	finally:
		for name, previous_mod in previous.items():
			if previous_mod is None:
				sys.modules.pop(name, None)
			else:
				sys.modules[name] = previous_mod


CUSTOM_COMPANIES = "custom_companies"


class TestExpenseClaimCustomCompanies(unittest.TestCase):
	"""hrms >= 3.15 : Employee.company, plus Employee.custom_companies."""

	def test_main_company_still_passes(self):
		module, _frappe_mod = _load_company_claim()
		claim = _company_claim(module, company=VS)
		claim.validate_employee_scope()
		self.assertEqual(claim.company, VS)

	def test_company_listed_in_custom_companies_passes(self):
		# DE/07917 : Solène, société principale VS, note EDC SARL.
		module, _frappe_mod = _load_company_claim(custom_companies=["EDC SARL", "SFML"])
		claim = _company_claim(module, company=EDC)
		claim.validate_employee_scope()
		self.assertEqual(claim.company, EDC)

	def test_table_row_with_company_field_passes(self):
		module, _frappe_mod = _load_company_claim(
			custom_companies=[{"company": EDC, "parent": EMPLOYEE}],
		)
		claim = _company_claim(module, company=EDC)
		claim.validate_employee_scope()
		self.assertEqual(claim.company, EDC)

	def test_multiselect_row_with_single_link_passes(self):
		module, _frappe_mod = _load_company_claim(
			custom_companies=[{"societe": EDC, "parent": EMPLOYEE, "idx": 1}],
		)
		claim = _company_claim(module, company=EDC)
		claim.validate_employee_scope()
		self.assertEqual(claim.company, EDC)

	def test_comma_separated_custom_companies_passes(self):
		module, _frappe_mod = _load_company_claim(
			custom_companies="EDC SARL, SFML",
			fieldtype="Small Text",
			child_doctype=None,
		)
		claim = _company_claim(module, company=EDC)
		claim.validate_employee_scope()
		self.assertEqual(claim.company, EDC)

	def test_json_list_custom_companies_passes(self):
		module, _frappe_mod = _load_company_claim(
			custom_companies='["EDC SARL", "SFML"]',
			fieldtype="Small Text",
			child_doctype=None,
		)
		claim = _company_claim(module, company=SFML)
		claim.validate_employee_scope()
		self.assertEqual(claim.company, SFML)

	def test_company_absent_from_main_and_custom_companies_is_rejected(self):
		module, _frappe_mod = _load_company_claim(custom_companies=["SFML"])
		claim = _company_claim(module, company=EDC)
		with self.assertRaises(_MismatchError) as caught:
			claim.validate_employee_scope()
		self.assertEqual(str(caught.exception), COMPANY_MISMATCH.format(EMPLOYEE, EDC))
		self.assertEqual(claim.company, EDC)

	def test_missing_custom_companies_keeps_native_rejection(self):
		module, _frappe_mod = _load_company_claim(custom_companies=None, fieldtype=None)
		claim = _company_claim(module, company=EDC)
		with self.assertRaises(_MismatchError) as caught:
			claim.validate_employee_scope()
		self.assertEqual(str(caught.exception), COMPANY_MISMATCH.format(EMPLOYEE, EDC))

	def test_empty_custom_companies_keeps_native_rejection(self):
		module, _frappe_mod = _load_company_claim(custom_companies=[])
		claim = _company_claim(module, company=EDC)
		with self.assertRaises(_MismatchError) as caught:
			claim.validate_employee_scope()
		self.assertEqual(str(caught.exception), COMPANY_MISMATCH.format(EMPLOYEE, EDC))

	def test_custom_companies_does_not_bypass_claim_for_others_check(self):
		module, _frappe_mod = _load_company_claim(
			custom_companies=[EDC],
			session_user="autre@example.com",
			can_claim_for_others=False,
		)
		claim = _company_claim(module, company=EDC)
		with self.assertRaises(_PermissionError) as caught:
			claim.validate_employee_scope()
		self.assertEqual(str(caught.exception), NOT_ALLOWED.format(EMPLOYEE))
		self.assertEqual(claim.company, EDC)

	def test_custom_companies_allows_claim_for_others_when_permitted(self):
		module, _frappe_mod = _load_company_claim(
			custom_companies=[EDC],
			session_user="autre@example.com",
			can_claim_for_others=True,
		)
		claim = _company_claim(module, company=EDC)
		claim.validate_employee_scope()
		self.assertEqual(claim.company, EDC)

	def test_hrms_without_validate_employee_scope_is_a_noop(self):
		frappe_mod = _make_company_frappe(custom_companies=[EDC])
		claim_module = types.ModuleType("hrms.hr.doctype.expense_claim.expense_claim")

		class ExpenseClaim:
			pass

		claim_module.ExpenseClaim = ExpenseClaim
		expense_module = types.ModuleType("hrms.hr.doctype.expense.expense")
		previous = {"frappe": sys.modules.get("frappe")}
		previous.update({name: sys.modules.get(name) for name in _HRMS_MODULES})
		sys.modules["frappe"] = frappe_mod
		sys.modules["hrms.hr.doctype.expense_claim.expense_claim"] = claim_module
		sys.modules["hrms.hr.doctype.expense.expense"] = expense_module
		try:
			path = Path(__file__).with_name("expense_claim.py")
			spec = importlib.util.spec_from_file_location("vt_expense_claim_legacy_scope", path)
			module = importlib.util.module_from_spec(spec)
			spec.loader.exec_module(module)
			claim = _company_claim(module, company=EDC)
			claim.validate_employee_scope()
			self.assertEqual(claim.company, EDC)
		finally:
			for name, previous_mod in previous.items():
				if previous_mod is None:
					sys.modules.pop(name, None)
				else:
					sys.modules[name] = previous_mod
