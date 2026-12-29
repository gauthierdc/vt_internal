"""Accepte l'attestation sur l'honneur comme justificatif d'une dépense (BE-12).

Dokos (hrms >= 3.16, commit 296225c3) bloque la soumission d'une note de frais
dans ``ExpenseClaim.validate_expense_receipts`` si ``Expense.receipt`` est vide.
Chez V&T, une dépense est justifiée si elle a un justificatif ou si
``custom_attestation_sur_lhonneur_de_note_de_frais`` est coché.

Les lignes non justifiées conservent le message d'hrms. À partir du commit
dd12a895, ``is_receipt_required(expense_type)`` (champ ``receipt_required``
sur Expense Claim Type) est respecté. À supprimer si Dokos propose un
réglage équivalent.

Depuis hrms 3.15, ``validate_employee_scope`` refuse une note dont la société
diffère de ``Employee.company``. Ce contrôle est désactivé pour le groupe :
la société de la note est présentée comme celle de l'employé le temps de
l'appel à hrms, puis rétablie. Le contrôle « You are not allowed to create
or modify an Expense Claim for Employee » reste celui d'hrms.
"""

import frappe
from frappe import _
from hrms.hr.doctype.expense_claim.expense_claim import ExpenseClaim

ATTESTATION = "custom_attestation_sur_lhonneur_de_note_de_frais"

# hrms 3.16.3 exige un justificatif pour tous les types. Le commit dd12a895
# ajoute is_receipt_required ; en son absence le contrôle reste inconditionnel.
try:
	from hrms.hr.doctype.expense.expense import is_receipt_required
except ImportError:

	def is_receipt_required(expense_type):
		return True


class VTExpenseClaim(ExpenseClaim):
	def validate_employee_scope(self):
		# Désactive seulement « Employee {0} does not belong to company: {1} ».
		# flags.ignore_employee_scope ne convient pas : il saute le contrôle
		# de droits, pas le contrôle de société.
		claim_company = self.company
		if self.employee and claim_company:
			employee_company = frappe.db.get_value("Employee", self.employee, "company")
			if employee_company and claim_company != employee_company:
				self.company = employee_company
		try:
			super().validate_employee_scope()
		finally:
			if claim_company:
				self.company = claim_company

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
