# Responsable du devis recopié depuis la commande des lignes (sans site).

import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

APP_ROOT = Path(__file__).resolve().parents[2]

if "frappe" not in sys.modules:
	sys.modules["frappe"] = MagicMock()

from vt_internal.vt_internal.events import sales_invoice
from vt_internal.vt_internal.patches.backfill_invoice_responsable_du_devis import (
	REQUETE,
	execute,
)


def _item(sales_order=None, item_code="VERRE", qty=1):
	return SimpleNamespace(sales_order=sales_order, item_code=item_code, qty=qty, income_account=None)


def _invoice(**kwargs):
	doc = SimpleNamespace(
		company="Vision d'O",
		custom_type_de_projet=None,
		custom_compte_de_produit=None,
		custom_insurance=0,
		is_down_payment_invoice=0,
		custom_responsable_du_devis="",
		items=[],
		packed_items=[],
	)
	for key, value in kwargs.items():
		setattr(doc, key, value)
	return doc


class TestResponsableFacture(unittest.TestCase):
	def setUp(self):
		self._get_value = sales_invoice.frappe.db.get_value

	def tearDown(self):
		sales_invoice.frappe.db.get_value = self._get_value

	def _orders(self, orders):
		def get_value(doctype, name, fieldname, *args, **kwargs):
			if doctype == "Sales Order" and fieldname == "custom_responsable_du_devis":
				return orders.get(name) or ""
			return 0

		sales_invoice.frappe.db.get_value = get_value

	def test_premiere_commande_non_vide(self):
		self._orders({"SO-1": "", "SO-2": "alice@exemple.fr"})
		doc = _invoice(items=[_item("SO-1"), _item(None), _item("SO-2")])
		sales_invoice.validate(doc)
		self.assertEqual(doc.custom_responsable_du_devis, "alice@exemple.fr")

	def test_ne_remplace_pas_une_saisie(self):
		self._orders({"SO-1": "autre@exemple.fr"})
		doc = _invoice(
			custom_responsable_du_devis="saisie@exemple.fr",
			items=[_item("SO-1")],
		)
		sales_invoice.validate(doc)
		self.assertEqual(doc.custom_responsable_du_devis, "saisie@exemple.fr")

	def test_requete_ne_touche_pas_modified(self):
		self.assertIn("tabSales Invoice Item", REQUETE)
		self.assertIn("tabSales Order", REQUETE)
		self.assertNotIn("modified", REQUETE.lower())
		self.assertIn("COALESCE(si.custom_responsable_du_devis, '') = ''", REQUETE)

	def test_fixture_du_champ(self):
		docs = json.loads((APP_ROOT / "fixtures" / "custom_field.json").read_text(encoding="utf-8"))
		champ = next(doc for doc in docs if doc["name"] == "Sales Invoice-custom_responsable_du_devis")
		self.assertEqual(champ["fieldname"], "custom_responsable_du_devis")
		self.assertEqual(champ["options"], "User")
		self.assertEqual(champ["allow_on_submit"], 1)
		hooks = (APP_ROOT / "hooks.py").read_text(encoding="utf-8")
		self.assertIn('"Sales Invoice-custom_responsable_du_devis"', hooks)
		self.assertNotIn("make_sales_invoice", hooks)

	def test_execute_appelle_le_sql(self):
		sales_invoice.frappe.db.has_column = MagicMock(return_value=True)
		sales_invoice.frappe.db.sql = MagicMock()
		# Le patch importe frappe tout seul.
		from vt_internal.vt_internal.patches import backfill_invoice_responsable_du_devis as patch

		patch.frappe.db.has_column = MagicMock(return_value=True)
		patch.frappe.db.sql = MagicMock()
		execute()
		patch.frappe.db.sql.assert_called_once_with(REQUETE)
