"""Rattrape le responsable du devis sur les factures validées depuis le 01/01/2026.

Le devis prime sur la commande lorsque les deux diffèrent (MAX du devis, puis
MAX de la commande). UPDATE direct : ``modified`` n'est pas touché
(équivalent de ``update_modified=False``) et aucune écriture n'est repostée.
"""

import frappe

# Même règle que la requête de simulation (4 033 factures remplissables).
REQUETE_RATTRAPAGE = """
UPDATE `tabSales Invoice` si
JOIN (
	SELECT sii.parent,
		COALESCE(
			MAX(NULLIF(q.custom_responsable_du_devis, '')),
			MAX(NULLIF(so.custom_responsable_du_devis, ''))
		) AS resp
	FROM `tabSales Invoice Item` sii
	LEFT JOIN `tabSales Order Item` soi ON soi.name = sii.so_detail
	LEFT JOIN `tabQuotation` q ON q.name = soi.prevdoc_docname
	LEFT JOIN `tabSales Order` so ON so.name = sii.sales_order
	GROUP BY sii.parent
) r ON r.parent = si.name
SET si.custom_responsable_du_devis = r.resp
WHERE si.docstatus = 1
	AND si.posting_date >= '2026-01-01'
	AND COALESCE(si.custom_responsable_du_devis, '') = ''
	AND r.resp IS NOT NULL
"""


def execute():
	if not frappe.db.has_column("Sales Invoice", "custom_responsable_du_devis"):
		return
	frappe.db.sql(REQUETE_RATTRAPAGE)
