# Copyright (c) 2026, Verre & Transparence and contributors
# Marges enregistrées sur Project = chiffres du dossier jaune (sans site Frappe).

import importlib
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

if "frappe" not in sys.modules or isinstance(sys.modules.get("frappe"), MagicMock):
	sys.modules["frappe"] = sys.modules.get("frappe") or MagicMock()


def _passthrough_whitelist(*args, **kwargs):
	"""Le décorateur @frappe.whitelist ne doit pas remplacer la fonction par un MagicMock."""

	def decorator(fn):
		return fn

	if len(args) == 1 and callable(args[0]) and not kwargs:
		return args[0]
	return decorator


sys.modules["frappe"].whitelist = _passthrough_whitelist
sys.modules["frappe"]._ = lambda text, *args, **kwargs: text

import frappe

importlib.reload(importlib.import_module("vt_internal.vt_internal.api.project_details"))
from vt_internal.vt_internal.api.project_details import project_details
from vt_internal.vt_internal.utils.margin_utils import calculate_margin
from vt_internal.vt_internal.utils.project_margin_fields import (
	CALCULATED_AT_FIELD,
	FIGURE_FIELDS,
	MARGIN_FIELDS,
	RECENT_PROJECT_DAYS,
)
from vt_internal.vt_internal.utils.project_margins import (
	_LABOUR_HOURS_SQL,
	_TIME_SPENT_SQL,
	assemble_dossier_figures,
	enqueue_from_doc,
	get_dossier_figures,
	projects_from_doc,
	refresh_open_and_recent_projects,
	refresh_project_margins,
)

# Lignes de commande : 500 € d'achats (coût 200) + 200 € de pose (coût 100).
SOI = [
	{
		"project": "P1",
		"name": "soi-achat",
		"amount": 500,
		"qty": 2,
		"base_unit_cost_price": 100,
		"product_bundle_name": "",
		"custom_pose_vt": 0,
	},
	{
		"project": "P1",
		"name": "soi-pose",
		"amount": 200,
		"qty": 4,
		"base_unit_cost_price": 25,
		"product_bundle_name": "",
		"custom_pose_vt": 1,
	},
]
# La matière consommée est volontairement énorme : le dossier jaune ne l'ajoute pas.
CONSUMED_MATERIAL = 999
PO_AMOUNT = 150
EXPENSE_CLAIM = 30
LABOUR_COST = 80
MANUFACTURING = 40
TOTAL_SALES_AMOUNT = 1000
SO_HOURS = (10.126, 1.005)
TIME_HOURS = 12.345

APP_ROOT = Path(__file__).resolve().parents[2]


def _restore_frappe_mocks():
	"""Les autres tests attendent un frappe.db.sql encore mocké."""
	frappe.db = MagicMock()
	frappe.enqueue = MagicMock()
	frappe.get_doc = MagicMock()
	frappe.get_all = MagicMock()
	frappe.utils = MagicMock()
	frappe.response = MagicMock()
	frappe.form_dict = MagicMock()
	frappe.log_error = MagicMock()
	frappe.get_traceback = MagicMock()
	from vt_internal.vt_internal.api import project_details as project_details_mod
	from vt_internal.vt_internal.utils import margin_utils as margin_utils_mod
	from vt_internal.vt_internal.utils import project_margins as project_margins_mod

	for owner in (
		margin_utils_mod.frappe,
		project_margins_mod.frappe,
		project_details_mod.frappe,
	):
		owner.db = MagicMock()


def _money(amount):
	return f"{float(amount):.2f} EUR"


def _install_folder_fakes(
	soi,
	sales_orders,
	fabrication,
	po_amount,
	manufacturing,
	sales_amount,
	labour_cost=LABOUR_COST,
	expense_claim=EXPENSE_CLAIM,
):
	"""Réponses DB partagées par project_details et get_dossier_figures."""

	def sql(query, *args, **kwargs):
		if "tabSales Order Item" in query:
			return [dict(row) for row in soi]
		if "tabPacked Item" in query:
			return []
		if "tabProject" in query and "total_costing_amount" in query:
			return [
				{
					"name": "P1",
					"total_costing_amount": labour_cost,
					"total_consumed_material_cost": CONSUMED_MATERIAL,
					"total_expense_claim": expense_claim,
				}
			]
		if "tabPurchase Order Item" in query and "GROUP BY" in query:
			return [("P1", po_amount)]
		if "tabPurchase Order Item" in query:
			return [(po_amount,)]
		if "tabFabrication VT" in query:
			return [("P1", manufacturing)]
		if "tabTimesheet Detail" in query:
			if kwargs.get("as_dict"):
				return [SimpleNamespace(hours=TIME_HOURS)]
			return [(TIME_HOURS,)]
		if "custom_labour_hours" in query:
			return [(sum(row.custom_labour_hours or 0 for row in sales_orders),)]
		if "tabSales Invoice" in query:
			return []
		raise AssertionError(f"SQL inattendue : {query[:240]}")

	def get_list(doctype, **kwargs):
		if doctype == "Sales Order":
			return list(sales_orders)
		if doctype == "Fabrication VT":
			return list(fabrication)
		return []

	def get_value(doctype, name, field, **kwargs):
		if doctype == "Project" and field == "total_sales_amount":
			return sales_amount
		return None

	def get_doc(doctype, name):
		return SimpleNamespace(
			name=name,
			total_expense_claim=expense_claim,
			total_costing_amount=labour_cost,
			total_sales_amount=sales_amount,
		)

	# Ces modules ont pu être importés avec un autre faux frappe.
	from vt_internal.vt_internal.api import project_details as project_details_mod
	from vt_internal.vt_internal.utils import margin_utils as margin_utils_mod
	from vt_internal.vt_internal.utils import project_margins as project_margins_mod

	response = {}
	form_dict = {"project": "P1"}
	for owner in (
		frappe,
		margin_utils_mod.frappe,
		project_margins_mod.frappe,
		project_details_mod.frappe,
	):
		owner.db.sql = sql
		owner.db.get_list = get_list
		owner.db.get_value = get_value
		owner.form_dict = form_dict
		owner.response = response
		owner.get_doc = get_doc
		owner.utils.fmt_money = lambda amount, currency=None, **kwargs: _money(amount)
		owner.utils.get_url_to_form = lambda dt, name: f"/{dt}/{name}"
		owner.utils.format_date = lambda value, *args, **kwargs: "" if value is None else str(value)
		owner.utils.getdate = lambda value=None, *args, **kwargs: value or "1900-01-01"
		owner.utils.date_diff = lambda end, start, *args, **kwargs: 0


def _sales_orders():
	return [
		SimpleNamespace(
			name="SO-1",
			status="To Deliver and Bill",
			grand_total=840,
			total=700,
			transaction_date="2026-01-15",
			markup_percentage=0,
			custom_labour_hours=SO_HOURS[0],
		),
		SimpleNamespace(
			name="SO-DRAFT",
			status="Draft",
			grand_total=0,
			total=0,
			transaction_date="2026-01-16",
			markup_percentage=0,
			custom_labour_hours=SO_HOURS[1],
		),
	]


def _fabrication():
	return [
		SimpleNamespace(
			name="FAB-1",
			status="Terminé",
			creation="2026-02-01",
			article="Vitrage",
			manufacturing_costs=MANUFACTURING,
			quantity=2,
		)
	]


class TestDossierFiguresMatchProjectDetails(unittest.TestCase):
	def test_stored_figures_equal_yellow_folder_html(self):
		orders = _sales_orders()
		_install_folder_fakes(SOI, orders, _fabrication(), PO_AMOUNT, MANUFACTURING, TOTAL_SALES_AMOUNT)

		project_details()
		html = frappe.response["message"]["html"]
		figures = get_dossier_figures("P1")

		theo_vente, theo_cost = 700, 300
		total_purchases = PO_AMOUNT + EXPENSE_CLAIM
		total_expenses = total_purchases + LABOUR_COST + MANUFACTURING
		self.assertEqual(total_expenses, 300)
		self.assertNotEqual(total_expenses, total_expenses + CONSUMED_MATERIAL)

		self.assertEqual(figures["vente_theorique"], theo_vente)
		self.assertEqual(figures["cout_theorique"], theo_cost)
		self.assertEqual(figures["marge_theorique"], theo_vente - theo_cost)
		self.assertEqual(figures["marge_theorique_percent"], round(calculate_margin(theo_vente, theo_cost)))
		self.assertEqual(figures["vente_reelle"], theo_vente)
		self.assertEqual(figures["cout_reel"], total_expenses)
		self.assertEqual(figures["marge_reelle"], theo_vente - total_expenses)
		self.assertEqual(
			figures["marge_reelle_percent"],
			round(calculate_margin(theo_vente, total_expenses)),
		)
		self.assertEqual(figures["heures_vendues"], round(sum(SO_HOURS), 2))
		self.assertEqual(figures["heures_reelles"], round(TIME_HOURS, 2))
		self.assertEqual(figures["achats_vendus"], 500)
		self.assertEqual(figures["achats_reels"], total_purchases + MANUFACTURING)
		self.assertEqual(figures["theo_margin_ach"], 60)
		self.assertEqual(figures["real_margin_ach"], 56)

		# Les mêmes nombres sont ceux écrits dans le HTML du dossier jaune.
		self.assertIn(f"{figures['marge_theorique_percent']} %", html)
		self.assertIn(f"{figures['marge_reelle_percent']} %", html)
		self.assertIn(f"{figures['theo_margin_ach']} %", html)
		self.assertIn(f"{figures['real_margin_ach']} %", html)
		self.assertIn(f"{figures['heures_vendues']} h", html)
		self.assertIn(f"{figures['heures_reelles']} h", html)
		self.assertIn(_money(figures["vente_reelle"]), html)
		self.assertIn(_money(figures["marge_reelle"]), html)
		self.assertIn(_money(figures["total_purchases"]), html)
		self.assertIn(_money(MANUFACTURING), html)
		self.assertIn(_money(LABOUR_COST), html)
		self.assertNotIn(str(CONSUMED_MATERIAL), html)
		# Théorique, réel, et le libellé « Bénéfice (57 % de marge) ».
		self.assertEqual(html.count("57 %"), 3)

	def test_real_sales_fall_back_to_project_total_when_no_order_lines(self):
		_install_folder_fakes([], [], [], 0, 0, TOTAL_SALES_AMOUNT, labour_cost=0, expense_claim=0)
		# Heures à zéro : pas de ligne de temps dans ce scénario.
		real_sql = frappe.db.sql

		def sql(query, *args, **kwargs):
			if "tabTimesheet Detail" in query:
				if kwargs.get("as_dict"):
					return [SimpleNamespace(hours=0)]
				return [(0,)]
			if "custom_labour_hours" in query:
				return [(0,)]
			return real_sql(query, *args, **kwargs)

		from vt_internal.vt_internal.api import project_details as project_details_mod
		from vt_internal.vt_internal.utils import margin_utils as margin_utils_mod
		from vt_internal.vt_internal.utils import project_margins as project_margins_mod

		for owner in (
			frappe,
			margin_utils_mod.frappe,
			project_margins_mod.frappe,
			project_details_mod.frappe,
		):
			owner.db.sql = sql

		project_details()
		html = frappe.response["message"]["html"]
		figures = get_dossier_figures("P1")

		self.assertEqual(figures["vente_theorique"], 0)
		self.assertEqual(figures["vente_reelle"], TOTAL_SALES_AMOUNT)
		self.assertEqual(figures["cout_reel"], 0)
		self.assertEqual(figures["marge_theorique_percent"], 0)
		self.assertEqual(figures["marge_reelle"], TOTAL_SALES_AMOUNT)
		self.assertEqual(figures["marge_reelle_percent"], 100)
		self.assertIn("0 %", html)
		self.assertIn("100 %", html)
		self.assertIn(_money(TOTAL_SALES_AMOUNT), html)

	def tearDown(self):
		_restore_frappe_mocks()

	def test_hour_queries_use_the_yellow_folder_filters(self):
		source = Path(project_details.__code__.co_filename).read_text(encoding="utf-8")
		self.assertIn("ts.docstatus != 2", source)
		self.assertIn("ts.docstatus != 2", _TIME_SPENT_SQL)
		self.assertIn("custom_exclude_from_statistics", source)
		self.assertIn("docstatus != 2", _LABOUR_HOURS_SQL)
		self.assertIn("custom_exclude_from_statistics != 1", _LABOUR_HOURS_SQL)
		self.assertIn("po.docstatus < 2", source)


class TestAssembleDossierFigures(unittest.TestCase):
	def test_consumed_material_is_not_part_of_the_inputs(self):
		figures = assemble_dossier_figures(
			theo_vente_global=0,
			theo_cost_global=40,
			theo_vente_ach=0,
			theo_cost_ach=40,
			total_purchase_order=10,
			total_expense_claim=None,
			total_costing_amount=5,
			total_manufacturing_cost=0,
			total_sales_amount=80,
			labour_hours_raw=None,
			time_spent_raw=1.2,
		)
		self.assertEqual(figures["vente_theorique"], 0)
		self.assertEqual(figures["vente_reelle"], 80)
		self.assertEqual(figures["cout_reel"], 15)
		self.assertEqual(figures["marge_theorique"], -40)
		self.assertEqual(figures["marge_theorique_percent"], 0)
		self.assertEqual(figures["marge_reelle"], 65)
		self.assertEqual(figures["marge_reelle_percent"], round(calculate_margin(80, 15)))
		self.assertEqual(figures["heures_vendues"], 0)
		self.assertEqual(figures["heures_reelles"], 1.2)


class TestRefreshAndSchedule(unittest.TestCase):
	def tearDown(self):
		_restore_frappe_mocks()

	def test_refresh_writes_readonly_fieldnames(self):
		figures = {key: index for index, key in enumerate(FIGURE_FIELDS)}
		figures.update(
			{
				"total_purchases": 0,
				"total_manufacturing_cost": 0,
				"total_costing_amount": 0,
				"theo_cost_ach": 0,
				"theo_margin_ach": 0,
				"real_margin_ach": 0,
				"diff_time": 0,
			}
		)
		saved = {}

		def set_value(doctype, name, values, update_modified=True):
			saved.update(doctype=doctype, name=name, values=values, update_modified=update_modified)

		frappe.db.exists = lambda doctype, name: True
		frappe.db.has_column = lambda doctype, field: True
		frappe.db.set_value = set_value
		frappe.utils.now = lambda: "2026-12-01 03:00:00"
		with patch(
			"vt_internal.vt_internal.utils.project_margins.get_dossier_figures",
			return_value=figures,
		):
			refresh_project_margins("P1")

		self.assertEqual(saved["doctype"], "Project")
		self.assertEqual(saved["name"], "P1")
		self.assertFalse(saved["update_modified"])
		for key, fieldname in FIGURE_FIELDS.items():
			self.assertEqual(saved["values"][fieldname], figures[key])
		self.assertEqual(saved["values"][CALCULATED_AT_FIELD], "2026-12-01 03:00:00")

	def test_refresh_skips_a_missing_project(self):
		frappe.db.exists = lambda doctype, name: False
		frappe.db.set_value = MagicMock()
		refresh_project_margins("GONE")
		frappe.db.set_value.assert_not_called()

	def test_nightly_targets_open_or_recently_modified_projects(self):
		frappe.utils.today = lambda: "2026-12-01"
		frappe.utils.add_days = lambda day, offset: f"{day}:{offset}"
		seen = {}

		def sql(query, params=None, *args, **kwargs):
			seen["query"] = query
			seen["params"] = params
			return [SimpleNamespace(name="P-OPEN"), SimpleNamespace(name="P-RECENT")]

		frappe.db.sql = sql
		frappe.db.commit = MagicMock()
		with patch("vt_internal.vt_internal.utils.project_margins.refresh_project_margins") as refresh:
			refresh_open_and_recent_projects()

		self.assertIn("status = 'Open'", seen["query"])
		self.assertIn("modified >= %s", seen["query"])
		self.assertEqual(seen["params"], (f"2026-12-01:{-RECENT_PROJECT_DAYS}",))
		self.assertEqual([call.args[0] for call in refresh.call_args_list], ["P-OPEN", "P-RECENT"])
		frappe.db.commit.assert_called()

	def test_submit_enqueues_after_commit_for_each_project(self):
		queued = []

		def enqueue(method, **kwargs):
			queued.append((method, kwargs))

		frappe.enqueue = enqueue
		doc = SimpleNamespace(
			project="P1",
			items=[SimpleNamespace(project="P2"), SimpleNamespace(project="P1")],
			time_logs=[SimpleNamespace(project="P3")],
			expenses=[],
		)
		enqueue_from_doc(doc, "on_submit")
		self.assertEqual(
			[kwargs["project"] for _method, kwargs in queued],
			["P1", "P2", "P3"],
		)
		self.assertTrue(all(kwargs["enqueue_after_commit"] for _method, kwargs in queued))
		self.assertTrue(all(kwargs["queue"] == "short" for _method, kwargs in queued))
		self.assertTrue(all(method.endswith("refresh_project_margins") for method, _kwargs in queued))

	def test_enqueue_failure_does_not_block_the_document(self):
		def enqueue(*args, **kwargs):
			raise RuntimeError("redis indisponible")

		frappe.enqueue = enqueue
		frappe.get_traceback = lambda: "traceback"
		frappe.log_error = MagicMock()
		doc = SimpleNamespace(project="P1", items=[], time_logs=[], expenses=[])
		enqueue_from_doc(doc, "on_cancel")
		frappe.log_error.assert_called()

	def test_projects_from_doc_reads_child_tables_and_dicts(self):
		doc = {
			"project": "P1",
			"items": [{"project": "P2"}, {"project": ""}, {}],
			"time_logs": [],
			"expenses": [{"project": "P2"}],
		}
		self.assertEqual(projects_from_doc(doc), ["P1", "P2"])


class TestFieldsAndHooks(unittest.TestCase):
	def test_custom_fixture_matches_the_field_spec(self):
		payload = json.loads((APP_ROOT / "vt_internal" / "custom" / "project.json").read_text())
		by_name = {field["fieldname"]: field for field in payload["custom_fields"]}
		previous = "total_expense_claim"
		for spec in MARGIN_FIELDS:
			field = by_name[spec["fieldname"]]
			self.assertEqual(field["label"], spec["label"])
			self.assertEqual(field["fieldtype"], spec["fieldtype"])
			self.assertEqual(field["insert_after"], spec["insert_after"])
			self.assertEqual(field["insert_after"], previous)
			self.assertEqual(field["read_only"], spec["read_only"])
			self.assertEqual(field["dt"], "Project")
			if spec["fieldtype"] not in ("Section Break", "Column Break"):
				self.assertEqual(field["read_only"], 1)
				self.assertEqual(field["no_copy"], 1)
			previous = spec["fieldname"]
		self.assertEqual(by_name["custom_marges_section"]["label"], "Marges")
		for fieldname in FIGURE_FIELDS.values():
			self.assertIn(fieldname, by_name)
		self.assertIn(CALCULATED_AT_FIELD, by_name)

	def test_patch_and_scheduler_are_registered(self):
		patches = (APP_ROOT / "patches.txt").read_text(encoding="utf-8")
		self.assertIn("vt_internal.vt_internal.patches.backfill_project_margins", patches)

		import vt_internal.hooks as hooks

		self.assertIn(
			"vt_internal.vt_internal.tasks.refresh_project_margins.refresh_open_and_recent_projects",
			hooks.scheduler_events["daily"],
		)
		hook = "vt_internal.vt_internal.utils.project_margins.enqueue_from_doc"
		for doctype in (
			"Sales Order",
			"Timesheet",
			"Purchase Order",
			"Expense",
			"Expense Claim",
			"Sales Invoice",
		):
			events = hooks.doc_events[doctype]
			for event in ("on_submit", "on_cancel"):
				handlers = events[event]
				if isinstance(handlers, str):
					handlers = [handlers]
				self.assertIn(hook, handlers, f"{doctype}.{event}")


if __name__ == "__main__":
	unittest.main()
