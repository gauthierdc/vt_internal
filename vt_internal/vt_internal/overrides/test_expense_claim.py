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
VS = "Vitrerie Stéphanoise"
EDC = "EDC SARL"
EMPLOYEE = "Solène Bresselle"


class _MismatchError(_ValidationError):
	pass


def _load_scope(custom_companies):
	frappe_mod = types.ModuleType("frappe")
	frappe_mod.ValidationError = _ValidationError

	def throw(msg, exc=None):
		raise (exc or Exception)(msg)

	def get_value(doctype, name, fieldname, *args, **kwargs):
		if doctype == "Employee" and name == EMPLOYEE and fieldname in ("company", ["company", "user_id"]):
			return VS if fieldname == "company" else (VS, "solene@example.com")
		return None

	def get_all(doctype, filters=None, pluck=None, fields=None):
		if doctype != "Employee Company":
			return []
		return list(custom_companies)

	frappe_mod.throw = throw
	frappe_mod._ = lambda message: message
	frappe_mod.get_all = get_all
	frappe_mod.db = types.SimpleNamespace(get_value=get_value)
	frappe_mod.session = types.SimpleNamespace(user="solene@example.com")

	claim_module = types.ModuleType("hrms.hr.doctype.expense_claim.expense_claim")

	class ExpenseClaim:
		def validate_employee_scope(self):
			employee_company, _user_id = frappe_mod.db.get_value(
				"Employee", self.employee, ["company", "user_id"]
			)
			if self.company != employee_company:
				frappe_mod.throw(COMPANY_MISMATCH.format(self.employee, self.company), exc=_MismatchError)

	claim_module.ExpenseClaim = ExpenseClaim
	expense_module = types.ModuleType("hrms.hr.doctype.expense.expense")

	previous = {"frappe": sys.modules.get("frappe")}
	previous.update({name: sys.modules.get(name) for name in _HRMS_MODULES})
	sys.modules["frappe"] = frappe_mod
	sys.modules["hrms.hr.doctype.expense_claim.expense_claim"] = claim_module
	sys.modules["hrms.hr.doctype.expense.expense"] = expense_module
	try:
		path = Path(__file__).with_name("expense_claim.py")
		spec = importlib.util.spec_from_file_location("vt_expense_claim_scope_under_test", path)
		module = importlib.util.module_from_spec(spec)
		spec.loader.exec_module(module)
		claim = module.VTExpenseClaim.__new__(module.VTExpenseClaim)
		claim.employee = EMPLOYEE
		claim.company = EDC
		return claim
	finally:
		for name, previous_mod in previous.items():
			if previous_mod is None:
				sys.modules.pop(name, None)
			else:
				sys.modules[name] = previous_mod


class TestExpenseClaimCustomCompanies(unittest.TestCase):
	def test_company_listed_in_custom_companies_passes(self):
		# DE/07917 : Solène, société principale VS, note EDC SARL.
		claim = _load_scope(["EDC SARL", "SFML"])
		claim.validate_employee_scope()
		self.assertEqual(claim.company, EDC)

	def test_company_not_listed_is_rejected(self):
		claim = _load_scope(["SFML"])
		with self.assertRaises(_MismatchError) as caught:
			claim.validate_employee_scope()
		self.assertEqual(str(caught.exception), COMPANY_MISMATCH.format(EMPLOYEE, EDC))
		self.assertEqual(claim.company, EDC)
