"""Rattrape le responsable du devis sur les factures où il est vide.

Une seule requête : la première commande des lignes (idx) qui a une valeur.
UPDATE direct, ``modified`` inchangé, factures soumises comprises.
"""

import frappe

# Le premier responsable non vide, dans l'ordre des lignes.
REQUETE = """
UPDATE `tabSales Invoice` si
INNER JOIN (
	SELECT sii.parent AS name,
		SUBSTRING_INDEX(
			GROUP_CONCAT(so.custom_responsable_du_devis ORDER BY sii.idx SEPARATOR 0x1e),
			0x1e,
			1
		) AS resp
	FROM `tabSales Invoice Item` sii
	INNER JOIN `tabSales Order` so ON so.name = sii.sales_order
	WHERE COALESCE(so.custom_responsable_du_devis, '') != ''
	GROUP BY sii.parent
) src ON src.name = si.name
SET si.custom_responsable_du_devis = src.resp
WHERE COALESCE(si.custom_responsable_du_devis, '') = ''
"""


def execute():
	if not frappe.db.has_column("Sales Invoice", "custom_responsable_du_devis"):
		return
	if not frappe.db.has_column("Sales Order", "custom_responsable_du_devis"):
		return
	frappe.db.sql(REQUETE)
