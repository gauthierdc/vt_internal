"""Enregistre sur Project les marges affichées par le dossier jaune.

Les formules restent celles de `margin_utils` (vente et coût théoriques,
`calculate_margin`, composantes de `get_project_costs`). L'assemblage reprend
`api.project_details` : le coût réel du dossier n'inclut pas la matière
consommée, les pourcentages sont arrondis à l'entier, et la vente réelle
retombe sur `total_sales_amount` quand il n'y a pas de lignes de commande.

Le dossier jaune lui-même n'est pas modifié : il continue de calculer à la volée.
"""

from types import SimpleNamespace

import frappe

from vt_internal.vt_internal.api.project_details import round_labour_hours_and_diff
from vt_internal.vt_internal.utils.margin_utils import (
	calculate_margin,
	get_project_costs,
	get_theoretical,
)
from vt_internal.vt_internal.utils.project_margin_fields import (
	CALCULATED_AT_FIELD,
	FIGURE_FIELDS,
	RECENT_PROJECT_DAYS,
)

# Même périmètre que le dossier jaune :
# - heures vendues : commandes non annulées, hors statistiques
#   (project_details.get_sales_orders, docstatus != 2)
# - heures réelles : feuilles de temps non annulées
#   (project_details.get_timesheets, docstatus != 2)
_LABOUR_HOURS_SQL = """
	SELECT COALESCE(SUM(custom_labour_hours), 0)
	FROM `tabSales Order`
	WHERE project = %s
	  AND docstatus != 2
	  AND custom_exclude_from_statistics != 1
"""

_TIME_SPENT_SQL = """
	SELECT COALESCE(SUM(tsd.hours), 0)
	FROM `tabTimesheet Detail` tsd
	JOIN `tabTimesheet` ts ON ts.name = tsd.parent
	WHERE tsd.project = %s AND ts.docstatus != 2
"""

_CHILD_TABLES = ("items", "time_logs", "expenses")


def assemble_dossier_figures(
	*,
	theo_vente_global,
	theo_cost_global,
	theo_vente_ach,
	theo_cost_ach,
	total_purchase_order,
	total_expense_claim,
	total_costing_amount,
	total_manufacturing_cost,
	total_sales_amount,
	labour_hours_raw,
	time_spent_raw,
):
	"""Même arithmétique que le dossier jaune, à partir de composantes déjà lues.

	`total_consumed_material_cost` n'est pas un paramètre : le dossier ne l'additionne pas.
	"""
	theo_vente_global = theo_vente_global or 0
	theo_cost_global = theo_cost_global or 0
	theo_vente_ach = theo_vente_ach or 0
	theo_cost_ach = theo_cost_ach or 0
	total_purchase_order = total_purchase_order or 0
	total_expense_claim = total_expense_claim or 0
	total_costing_amount = total_costing_amount or 0
	total_manufacturing_cost = total_manufacturing_cost or 0
	total_sales_amount = total_sales_amount or 0

	total_purchases = total_purchase_order + total_expense_claim
	total_expenses = total_purchases + total_costing_amount + total_manufacturing_cost
	real_cost_ach = total_purchases + total_manufacturing_cost
	# 0 est falsy : on retombe sur le total vendu du projet, comme project_details.
	vente = theo_vente_global or total_sales_amount
	time_spent = round(time_spent_raw or 0, 2)
	labour_hours, diff_time = round_labour_hours_and_diff(
		[SimpleNamespace(custom_labour_hours=labour_hours_raw or 0)],
		time_spent,
	)
	return {
		"vente_theorique": theo_vente_global,
		"cout_theorique": theo_cost_global,
		"marge_theorique": theo_vente_global - theo_cost_global,
		"marge_theorique_percent": round(calculate_margin(theo_vente_global, theo_cost_global)),
		"vente_reelle": vente,
		"cout_reel": total_expenses,
		"marge_reelle": vente - total_expenses,
		"marge_reelle_percent": round(calculate_margin(vente, total_expenses)),
		"heures_vendues": labour_hours,
		"heures_reelles": time_spent,
		"achats_vendus": theo_vente_ach,
		"achats_reels": real_cost_ach,
		"total_purchases": total_purchases,
		"total_manufacturing_cost": total_manufacturing_cost,
		"total_costing_amount": total_costing_amount,
		"theo_cost_ach": theo_cost_ach,
		"theo_margin_ach": round(calculate_margin(theo_vente_ach, theo_cost_ach)),
		"real_margin_ach": round(calculate_margin(theo_vente_ach, real_cost_ach)),
		"diff_time": diff_time,
	}


def get_dossier_figures(project):
	"""Chiffres du dossier jaune pour un projet, lus via margin_utils."""
	theo_vente, theo_cost = get_theoretical(project, "global")
	theo_vente_ach, theo_cost_ach = get_theoretical(project, "Achats")
	costs = get_project_costs(project)
	total_sales_amount = frappe.db.get_value("Project", project, "total_sales_amount")
	labour_hours_raw = frappe.db.sql(_LABOUR_HOURS_SQL, project)[0][0]
	time_spent_raw = frappe.db.sql(_TIME_SPENT_SQL, project)[0][0]
	return assemble_dossier_figures(
		theo_vente_global=theo_vente,
		theo_cost_global=theo_cost,
		theo_vente_ach=theo_vente_ach,
		theo_cost_ach=theo_cost_ach,
		total_purchase_order=costs["total_purchase_order"],
		total_expense_claim=costs["total_expense_claim"],
		total_costing_amount=costs["total_costing_amount"],
		total_manufacturing_cost=costs["total_manufacturing_cost"],
		total_sales_amount=total_sales_amount,
		labour_hours_raw=labour_hours_raw,
		time_spent_raw=time_spent_raw,
	)


def _figures_to_values(figures):
	values = {fieldname: figures[key] for key, fieldname in FIGURE_FIELDS.items()}
	values[CALCULATED_AT_FIELD] = frappe.utils.now()
	return values


def refresh_project_margins(project):
	"""Recalcule et écrit les marges d'un projet. Sans effet s'il n'existe plus."""
	if not project or not frappe.db.exists("Project", project):
		return
	if not frappe.db.has_column("Project", "custom_vente_theorique"):
		return
	figures = get_dossier_figures(project)
	# update_modified=False : le calcul ne doit pas rallonger la fenêtre « modifié récemment ».
	frappe.db.set_value("Project", project, _figures_to_values(figures), update_modified=False)


def project_names_to_refresh():
	"""Projets ouverts, ou modifiés dans les RECENT_PROJECT_DAYS derniers jours."""
	cutoff = frappe.utils.add_days(frappe.utils.today(), -RECENT_PROJECT_DAYS)
	rows = frappe.db.sql(
		"""
		SELECT name
		FROM `tabProject`
		WHERE status = 'Open'
		   OR modified >= %s
		""",
		(cutoff,),
		as_dict=True,
	)
	return [row.name for row in rows]


def refresh_open_and_recent_projects():
	"""Tâche nocturne. Une erreur sur un projet n'empêche pas les suivants."""
	for name in project_names_to_refresh():
		try:
			refresh_project_margins(name)
		except Exception:
			frappe.log_error(title=f"Marges projet {name}", message=frappe.get_traceback())
	frappe.db.commit()


def backfill_all_project_margins():
	"""Remplit les marges de tous les projets existants.

	À lancer après migration, ou à la main :
	    bench --site <site> execute vt_internal.vt_internal.utils.project_margins.backfill_all_project_margins
	"""
	rows = frappe.get_all("Project", fields=["name"], order_by="name asc")
	names = [row.name for row in rows]
	for index, name in enumerate(names, start=1):
		try:
			refresh_project_margins(name)
		except Exception:
			frappe.log_error(title=f"Marges projet {name}", message=frappe.get_traceback())
		if index % 50 == 0:
			frappe.db.commit()
	frappe.db.commit()
	return len(names)


def _project_name(value):
	if not value:
		return None
	if isinstance(value, str):
		return value or None
	getter = getattr(value, "get", None)
	if callable(getter):
		found = getter("project")
		if found:
			return found
	return getattr(value, "project", None) or None


def projects_from_doc(doc):
	"""Projets cités sur l'en-tête ou les lignes (commande, feuille de temps, dépense)."""
	found = []
	seen = set()

	def add(name):
		if name and name not in seen:
			seen.add(name)
			found.append(name)

	add(_project_name(doc))
	getter = getattr(doc, "get", None)
	for table in _CHILD_TABLES:
		rows = getter(table) if callable(getter) else getattr(doc, table, None)
		for row in rows or []:
			add(_project_name(row))
	return found


def enqueue_from_doc(doc, method=None):
	"""Planifie le recalcul après commit, sans allonger la validation.

	Une file indisponible est journalisée : la validation de la pièce ne doit pas échouer.
	La tâche nocturne rattrape les projets ouverts.
	"""
	for project in projects_from_doc(doc):
		try:
			frappe.enqueue(
				"vt_internal.vt_internal.utils.project_margins.refresh_project_margins",
				queue="short",
				enqueue_after_commit=True,
				project=project,
			)
		except Exception:
			frappe.log_error(title=f"Marges projet {project}", message=frappe.get_traceback())
