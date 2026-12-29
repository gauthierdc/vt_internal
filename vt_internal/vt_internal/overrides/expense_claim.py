"""Overrides Expense Claim : justificatif (BE-12) et sociétés multiples.

Dokos (hrms >= 3.16, commit 296225c3) bloque la soumission d'une note de frais
dans ``ExpenseClaim.validate_expense_receipts`` si ``Expense.receipt`` est vide.
Chez V&T, une dépense est justifiée si elle a un justificatif ou si
``custom_attestation_sur_lhonneur_de_note_de_frais`` est coché.

Les lignes non justifiées conservent le message d'hrms. À partir du commit
dd12a895, ``is_receipt_required(expense_type)`` (champ ``receipt_required``
sur Expense Claim Type) est respecté. À supprimer si Dokos propose un
réglage équivalent.

Depuis hrms 3.15, ``ExpenseClaim.validate`` appelle
``validate_employee_scope``, qui refuse la note si ``Employee.company``
diffère de la société de la note (« Employee {0} does not belong to
company: {1} »). Les salariés du groupe ont une société principale et
d'autres sociétés dans le champ personnalisé ``custom_companies``. Ce
contrôle accepte ces sociétés et laisse le reste de la méthode hrms
(droits, flags Dokos) inchangé.
"""

import json

import frappe
from frappe import _
from hrms.hr.doctype.expense_claim.expense_claim import ExpenseClaim

ATTESTATION = "custom_attestation_sur_lhonneur_de_note_de_frais"
CUSTOM_COMPANIES = "custom_companies"

# Champs techniques d'une ligne de table enfant Frappe.
_CHILD_META_FIELDS = {
	"name",
	"owner",
	"creation",
	"modified",
	"modified_by",
	"docstatus",
	"idx",
	"parent",
	"parentfield",
	"parenttype",
	"doctype",
}

# hrms 3.16.3 exige un justificatif pour tous les types. Le commit dd12a895
# ajoute is_receipt_required ; en son absence le contrôle reste inconditionnel.
try:
	from hrms.hr.doctype.expense.expense import is_receipt_required
except ImportError:

	def is_receipt_required(expense_type):
		return True


def get_employee_custom_companies(employee):
	"""Sociétés listées dans Employee.custom_companies.

	Le champ n'est pas exporté dans les fixtures de vt_internal. La lecture
	accepte une table enfant, un Table MultiSelect, une liste JSON ou un
	texte séparé par des virgules. Champ absent ou illisible : ensemble vide,
	le contrôle natif s'applique alors tel quel.
	"""
	if not employee:
		return set()

	value = _custom_companies_value(employee)
	return _companies_from_value(value)


def _custom_companies_value(employee):
	field = _employee_custom_companies_field()
	if field is not None:
		fieldtype = getattr(field, "fieldtype", None)
		options = getattr(field, "options", None)
		if fieldtype in ("Table", "Table MultiSelect") and options:
			return _child_table_rows(employee, options)
		return _scalar_custom_companies(employee)

	# Meta indisponible : get_doc charge aussi bien une table qu'un champ scalaire.
	return _custom_companies_from_doc(employee)


def _employee_custom_companies_field():
	get_meta = getattr(frappe, "get_meta", None)
	if not callable(get_meta):
		return None
	try:
		meta = get_meta("Employee")
	except Exception:
		return None
	if not meta:
		return None
	getter = getattr(meta, "get_field", None)
	if not callable(getter):
		return None
	try:
		return getter(CUSTOM_COMPANIES)
	except Exception:
		return None


def _child_table_rows(employee, child_doctype):
	get_all = getattr(frappe, "get_all", None)
	if callable(get_all):
		try:
			return (
				get_all(
					child_doctype,
					filters={
						"parent": employee,
						"parenttype": "Employee",
						"parentfield": CUSTOM_COMPANIES,
					},
					fields=["*"],
				)
				or []
			)
		except Exception:
			pass
	return _custom_companies_from_doc(employee)


def _scalar_custom_companies(employee):
	db = getattr(frappe, "db", None)
	get_value = getattr(db, "get_value", None)
	if callable(get_value):
		try:
			return get_value("Employee", employee, CUSTOM_COMPANIES)
		except Exception:
			pass
	return _custom_companies_from_doc(employee)


def _custom_companies_from_doc(employee):
	get_doc = getattr(frappe, "get_doc", None)
	if not callable(get_doc):
		return None
	try:
		doc = get_doc("Employee", employee)
	except Exception:
		return None
	if doc is None:
		return None
	getter = getattr(doc, "get", None)
	if callable(getter):
		return getter(CUSTOM_COMPANIES)
	return getattr(doc, CUSTOM_COMPANIES, None)


def _companies_from_value(value):
	if value is None or value == "":
		return set()
	if isinstance(value, str):
		return _companies_from_string(value)
	if isinstance(value, dict):
		company = _company_from_row(value)
		return {company} if company else set()
	if isinstance(value, (list, tuple, set)):
		companies = set()
		for item in value:
			companies.update(_companies_from_value(item))
		return companies
	company = _company_from_row(value)
	return {company} if company else set()


def _companies_from_string(value):
	text = value.strip()
	if not text:
		return set()
	if text[0] in "[{":
		try:
			return _companies_from_value(json.loads(text))
		except (TypeError, ValueError):
			pass
	parts = []
	for chunk in text.replace(";", ",").replace("\n", ",").split(","):
		name = chunk.strip()
		if name:
			parts.append(name)
	return set(parts)


def _company_from_row(row):
	if row is None:
		return None
	if isinstance(row, str):
		return row.strip() or None

	for key in ("company", "custom_company"):
		found = _row_get(row, key)
		if found:
			return found

	# Table MultiSelect : en général un seul Link hors champs techniques.
	candidates = []
	for key, found in _row_items(row):
		if key in _CHILD_META_FIELDS or not found or not isinstance(found, str):
			continue
		candidates.append(found)
	if len(candidates) == 1:
		return candidates[0]
	return None


def _row_get(row, key):
	if isinstance(row, dict):
		value = row.get(key)
	else:
		getter = getattr(row, "get", None)
		value = getter(key) if callable(getter) else getattr(row, key, None)
	if isinstance(value, str):
		value = value.strip()
	return value or None


def _row_items(row):
	if isinstance(row, dict):
		return list(row.items())
	as_dict = getattr(row, "as_dict", None)
	if callable(as_dict):
		try:
			data = as_dict()
		except Exception:
			data = None
		if isinstance(data, dict):
			return list(data.items())
	return [
		(key, getattr(row, key, None))
		for key in dir(row)
		if not key.startswith("_") and not callable(getattr(row, key, None))
	]


class VTExpenseClaim(ExpenseClaim):
	def validate_employee_scope(self):
		# hrms < 3.15 : pas de validate_employee_scope, rien à assouplir.
		parent = getattr(super(), "validate_employee_scope", None)
		if not callable(parent):
			return

		employee_company = None
		if self.employee:
			employee_company = frappe.db.get_value("Employee", self.employee, "company")

		# Société de la note absente de Employee.company mais présente dans
		# custom_companies : on présente la société principale le temps du
		# contrôle hrms, puis on rétablit la société de la note. Les autres
		# contrôles de validate_employee_scope (droits, flags Dokos) restent
		# ceux d'hrms. Société hors des deux listes : le throw natif est conservé.
		if (
			self.company
			and employee_company
			and self.company != employee_company
			and self.company in get_employee_custom_companies(self.employee)
		):
			claim_company = self.company
			self.company = employee_company
			try:
				parent()
			finally:
				self.company = claim_company
			return

		parent()

	def validate_expense_receipts(self):
		# Msgid identiques à hrms 3.16.3 (et à develop) : la traduction
		# hrms/locale/fr.po reste « Impossible de valider la note de frais :
		# un justificatif est manquant pour la ligne {0}. »
		missing_lines = []
		for detail in self.get("expenses") or []:
			if not detail.expense:
				continue

			receipt, attested = frappe.db.get_value("Expense", detail.expense, ["receipt", ATTESTATION]) or (
				None,
				0,
			)
			if receipt or attested:
				continue
			if is_receipt_required(detail.expense_type):
				missing_lines.append(str(detail.idx))

		if missing_lines:
			if len(missing_lines) == 1:
				msg = _("Cannot submit the expense claim: a receipt is missing for row {0}.").format(
					missing_lines[0]
				)
			else:
				msg = _("Cannot submit the expense claim: receipts are missing for rows {0}.").format(
					", ".join(missing_lines)
				)
			frappe.throw(msg, exc=frappe.ValidationError)
