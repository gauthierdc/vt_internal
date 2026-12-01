# Origine devis / client : règle métier, ordre des champs, fixtures.
# Sans site Frappe.

import json
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock

APP_ROOT = Path(__file__).resolve().parents[1]

if "frappe" not in sys.modules:
	sys.modules["frappe"] = MagicMock()

from vt_internal.vt_internal.origine import (
	RECURRENT_SOURCE,
	move_field_after,
	set_quotation_utm_source,
	utm_source_for_customer,
)


class TestUtmSourceForCustomer(unittest.TestCase):
	def test_recurrent_and_en_compte_force_recurrent_source(self):
		self.assertEqual(utm_source_for_customer("Récurrent", "Salon"), RECURRENT_SOURCE)
		self.assertEqual(utm_source_for_customer("En compte", None), RECURRENT_SOURCE)
		self.assertEqual(utm_source_for_customer("En compte", "Bouche à oreille"), RECURRENT_SOURCE)

	def test_prescripteur_is_not_auto_recurrent(self):
		self.assertEqual(utm_source_for_customer("Prescripteur", "Architecte"), "Architecte")
		self.assertIsNone(utm_source_for_customer("Prescripteur", None))
		self.assertIsNone(utm_source_for_customer("Prescripteur", ""))

	def test_other_statuses_copy_customer_origin_when_set(self):
		self.assertEqual(utm_source_for_customer("Ponctuel", "Site web"), "Site web")
		self.assertEqual(utm_source_for_customer("Prospect", "Recommandation"), "Recommandation")
		self.assertIsNone(utm_source_for_customer("Ponctuel", None))
		self.assertIsNone(utm_source_for_customer(None, None))
		self.assertIsNone(utm_source_for_customer("", ""))


class _Doc(dict):
	def get(self, key, default=None):
		return super().get(key, default)

	def __getattr__(self, key):
		try:
			return self[key]
		except KeyError:
			raise AttributeError(key) from None

	def __setattr__(self, key, value):
		self[key] = value


class TestSetQuotationUtmSource(unittest.TestCase):
	def setUp(self):
		self.frappe = sys.modules["frappe"]
		self.db = MagicMock()
		self.frappe.db = self.db
		self.db.has_column.return_value = True

	def _customer(self, status, origine):
		self.db.get_value.return_value = {
			"custom_internal_status": status,
			"custom_origine": origine,
		}

	def test_fills_empty_source_from_recurrent_customer(self):
		self._customer("Récurrent", "Salon")
		doc = _Doc(quotation_to="Customer", party_name="DUPONT2412", utm_source=None)

		set_quotation_utm_source(doc)

		self.assertEqual(doc.utm_source, RECURRENT_SOURCE)

	def test_copies_customer_origin_otherwise(self):
		self._customer("Ponctuel", "Site web")
		doc = _Doc(quotation_to="Customer", party_name="DUPONT2412", utm_source="")

		set_quotation_utm_source(doc)

		self.assertEqual(doc.utm_source, "Site web")

	def test_does_not_overwrite_a_value_already_set(self):
		self._customer("Récurrent", "Salon")
		doc = _Doc(quotation_to="Customer", party_name="DUPONT2412", utm_source="Salon")

		set_quotation_utm_source(doc)

		self.assertEqual(doc.utm_source, "Salon")
		self.db.get_value.assert_not_called()

	def test_ignores_lead_and_missing_customer(self):
		doc = _Doc(quotation_to="Lead", party_name="LEAD-1", utm_source=None)
		set_quotation_utm_source(doc)
		self.assertIsNone(doc.utm_source)
		self.db.get_value.assert_not_called()

		self.db.get_value.return_value = None
		doc = _Doc(quotation_to="Customer", party_name="ABSENT", utm_source=None)
		set_quotation_utm_source(doc)
		self.assertIsNone(doc.utm_source)

	def test_skips_when_customer_columns_are_not_migrated(self):
		self.db.has_column.return_value = False
		doc = _Doc(quotation_to="Customer", party_name="DUPONT2412", utm_source=None)

		set_quotation_utm_source(doc)

		self.assertIsNone(doc.utm_source)
		self.db.get_value.assert_not_called()


class TestMoveFieldAfter(unittest.TestCase):
	def test_moves_utm_source_just_after_introducer(self):
		order = [
			"customer_section",
			"party_name",
			"custom_business_introducer",
			"customer_name",
			"utm_analytics_section",
			"utm_source",
			"utm_medium",
		]

		moved = move_field_after(order, "utm_source", "custom_business_introducer")

		self.assertEqual(
			moved,
			[
				"customer_section",
				"party_name",
				"custom_business_introducer",
				"utm_source",
				"customer_name",
				"utm_analytics_section",
				"utm_medium",
			],
		)
		self.assertEqual(order[-2], "utm_source")

	def test_already_placed_returns_the_same_order(self):
		order = ["custom_business_introducer", "utm_source", "customer_name"]
		self.assertEqual(move_field_after(order, "utm_source", "custom_business_introducer"), order)

	def test_missing_anchor_does_not_invent_an_order(self):
		self.assertIsNone(
			move_field_after(["utm_source", "customer_name"], "utm_source", "custom_business_introducer")
		)
		self.assertIsNone(
			move_field_after(["custom_business_introducer"], "utm_source", "custom_business_introducer")
		)


class TestFixtures(unittest.TestCase):
	def test_hooks_filters_match_shipped_fixture_names(self):
		hooks = (APP_ROOT / "hooks.py").read_text(encoding="utf-8")
		for filename, doctype in (
			("custom_field.json", "Custom Field"),
			("property_setter.json", "Property Setter"),
		):
			docs = json.loads((APP_ROOT / "fixtures" / filename).read_text(encoding="utf-8"))
			self.assertTrue(docs)
			for doc in docs:
				self.assertEqual(doc["doctype"], doctype)
				self.assertIn(f'"{doc["name"]}"', hooks)

	def test_customer_origin_field_is_optional_link(self):
		docs = json.loads((APP_ROOT / "fixtures" / "custom_field.json").read_text(encoding="utf-8"))
		field = docs[0]
		self.assertEqual(field["name"], "Customer-custom_origine")
		self.assertEqual(field["dt"], "Customer")
		self.assertEqual(field["fieldtype"], "Link")
		self.assertEqual(field["options"], "UTM Source")
		self.assertEqual(field["insert_after"], "custom_internal_status")
		self.assertEqual(field["label"], "Origine du client")
		self.assertEqual(field["reqd"], 0)

	def test_quotation_source_label_and_visibility(self):
		docs = json.loads((APP_ROOT / "fixtures" / "property_setter.json").read_text(encoding="utf-8"))
		by_name = {doc["name"]: doc for doc in docs}
		self.assertEqual(by_name["Quotation-utm_source-label"]["value"], "Origine du devis")
		self.assertEqual(by_name["Quotation-utm_source-label"]["doc_type"], "Quotation")
		self.assertEqual(by_name["Quotation-utm_source-hidden"]["value"], "0")
		self.assertEqual(by_name["Quotation-utm_source-hidden"]["field_name"], "utm_source")
		for doc in docs:
			self.assertNotEqual(doc["field_name"], "utm_analytics_section")

	def test_quick_entry_includes_optional_origin(self):
		source = (APP_ROOT / "public" / "js" / "customer_quick_entry.bundle.js").read_text(encoding="utf-8")
		start = source.index('fieldname: "custom_origine"')
		block = source[source.rfind("{", 0, start) : source.index("}", start)]
		self.assertIn('options: "UTM Source"', block)
		self.assertNotIn("reqd", block)
		self.assertIn("customer_doc.custom_origine = values.custom_origine", source)


class TestPatchDoesNotTouchExistingRows(unittest.TestCase):
	def test_existing_utm_source_is_left_untouched(self):
		frappe = sys.modules["frappe"]
		frappe.db = MagicMock()
		frappe.db.exists.side_effect = lambda doctype, name=None: True
		frappe.new_doc = MagicMock()

		from vt_internal.vt_internal.origine import ensure_recurrent_utm_source

		ensure_recurrent_utm_source()

		frappe.new_doc.assert_not_called()
