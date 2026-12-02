# Responsable du devis sur les factures de vente, sans site Frappe.

import json
import sqlite3
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

APP_ROOT = Path(__file__).resolve().parents[1]

if "frappe" not in sys.modules:
	sys.modules["frappe"] = MagicMock()

frappe = sys.modules["frappe"]

from vt_internal.vt_internal.events import sales_invoice as evenements_facture
from vt_internal.vt_internal.patches.set_responsable_du_devis_sur_factures import (
	REQUETE_RATTRAPAGE,
	execute as executer_patch,
)
from vt_internal.vt_internal.responsable_devis import (
	appliquer_responsable_depuis_commande,
	make_sales_invoice_depuis_bon_de_livraison,
	make_sales_invoice_depuis_commande,
	renseigner_responsable_du_devis,
)


def _ligne(**kwargs):
	champs = {"so_detail": None, "sales_order": None, "item_code": "VERRE", "qty": 1}
	champs.update(kwargs)
	return SimpleNamespace(**champs)


class _Base(unittest.TestCase):
	"""``frappe.db.get_value`` et ``frappe.get_all`` branchés sur un petit jeu."""

	def setUp(self):
		self.db = frappe.db
		self.get_all = frappe.get_all
		self.valeurs = {}
		self.listes = {}
		frappe.db.get_value = self._get_value
		frappe.get_all = self._get_all

	def tearDown(self):
		frappe.db = self.db
		frappe.get_all = self.get_all

	def _get_value(self, doctype, name, fieldname, *args, **kwargs):
		if isinstance(fieldname, (list, tuple)):
			return self.valeurs.get((doctype, name))
		return self.valeurs.get((doctype, name, fieldname))

	def _get_all(self, doctype, **kwargs):
		return list(self.listes.get(doctype, []))


class TestFilet(unittest.TestCase):
	def test_ne_remplace_pas_une_valeur_saisie(self):
		doc = SimpleNamespace(
			custom_responsable_du_devis="saisie@exemple.fr",
			items=[_ligne(so_detail="SOI-1", sales_order="SO-1")],
			project="P-1",
		)
		frappe.db.get_value = MagicMock(side_effect=AssertionError("lecture interdite"))
		try:
			renseigner_responsable_du_devis(doc)
		finally:
			frappe.db.get_value = MagicMock()
		self.assertEqual(doc.custom_responsable_du_devis, "saisie@exemple.fr")


class TestOrdreDuFilet(_Base):
	def test_le_devis_prime_sur_la_commande(self):
		self.valeurs[("Sales Order Item", "SOI-1")] = {
			"prevdoc_docname": "DEV-1",
			"prevdoc_doctype": "Quotation",
		}
		self.valeurs[("Quotation", "DEV-1", "custom_responsable_du_devis")] = "devis@exemple.fr"
		self.valeurs[("Sales Order", "SO-1", "custom_responsable_du_devis")] = "commande@exemple.fr"
		doc = SimpleNamespace(
			custom_responsable_du_devis="",
			items=[_ligne(so_detail="SOI-1", sales_order="SO-1")],
			project=None,
		)
		renseigner_responsable_du_devis(doc)
		self.assertEqual(doc.custom_responsable_du_devis, "devis@exemple.fr")

	def test_commande_de_la_ligne_si_le_devis_est_vide(self):
		self.valeurs[("Sales Order Item", "SOI-1")] = {
			"prevdoc_docname": "DEV-1",
			"prevdoc_doctype": "Quotation",
		}
		self.valeurs[("Quotation", "DEV-1", "custom_responsable_du_devis")] = ""
		self.valeurs[("Sales Order", "SO-1", "custom_responsable_du_devis")] = "commande@exemple.fr"
		doc = SimpleNamespace(
			custom_responsable_du_devis=None,
			items=[_ligne(so_detail="SOI-1", sales_order="SO-1")],
			project=None,
		)
		renseigner_responsable_du_devis(doc)
		self.assertEqual(doc.custom_responsable_du_devis, "commande@exemple.fr")

	def test_ignore_la_ligne_de_section_et_prend_la_suivante(self):
		self.valeurs[("Sales Order Item", "SOI-2")] = {
			"prevdoc_docname": "DEV-2",
			"prevdoc_doctype": "Quotation",
		}
		self.valeurs[("Quotation", "DEV-2", "custom_responsable_du_devis")] = "suite@exemple.fr"
		doc = SimpleNamespace(
			custom_responsable_du_devis=None,
			items=[_ligne(), _ligne(so_detail="SOI-2", sales_order="SO-2")],
			project=None,
		)
		renseigner_responsable_du_devis(doc)
		self.assertEqual(doc.custom_responsable_du_devis, "suite@exemple.fr")

	def test_commande_du_projet_en_dernier_recours(self):
		self.valeurs[("Project", "P-1", "sales_order")] = None
		self.listes["Sales Order"] = [
			{"name": "SO-9", "custom_responsable_du_devis": "projet@exemple.fr"},
		]
		doc = SimpleNamespace(
			custom_responsable_du_devis=None,
			items=[_ligne()],
			project="P-1",
		)
		renseigner_responsable_du_devis(doc)
		self.assertEqual(doc.custom_responsable_du_devis, "projet@exemple.fr")

	def test_lien_sales_order_du_projet(self):
		self.valeurs[("Project", "P-1", "sales_order")] = "SO-LIE"
		self.valeurs[("Sales Order", "SO-LIE", "custom_responsable_du_devis")] = "lie@exemple.fr"
		doc = SimpleNamespace(custom_responsable_du_devis=None, items=[], project="P-1")
		renseigner_responsable_du_devis(doc)
		self.assertEqual(doc.custom_responsable_du_devis, "lie@exemple.fr")


class TestMappingCommande(_Base):
	def test_la_commande_prime_a_la_creation(self):
		self.valeurs[("Sales Order", "SO-1", "custom_responsable_du_devis")] = "commande@exemple.fr"
		self.listes["Sales Order Item"] = [
			{"prevdoc_docname": "DEV-1", "prevdoc_doctype": "Quotation"},
		]
		self.valeurs[("Quotation", "DEV-1", "custom_responsable_du_devis")] = "devis@exemple.fr"
		facture = SimpleNamespace(custom_responsable_du_devis=None)
		appliquer_responsable_depuis_commande(facture, "SO-1")
		self.assertEqual(facture.custom_responsable_du_devis, "commande@exemple.fr")

	def test_devis_si_la_commande_est_vide(self):
		self.valeurs[("Sales Order", "SO-1", "custom_responsable_du_devis")] = ""
		self.listes["Sales Order Item"] = [
			{"prevdoc_docname": "DEV-1", "prevdoc_doctype": "Quotation"},
		]
		self.valeurs[("Quotation", "DEV-1", "custom_responsable_du_devis")] = "devis@exemple.fr"
		facture = SimpleNamespace(custom_responsable_du_devis=None)
		appliquer_responsable_depuis_commande(facture, "SO-1")
		self.assertEqual(facture.custom_responsable_du_devis, "devis@exemple.fr")

	def test_le_mapper_nest_pas_ecrase(self):
		facture = SimpleNamespace(custom_responsable_du_devis="deja@exemple.fr")
		appliquer_responsable_depuis_commande(facture, "SO-1")
		self.assertEqual(facture.custom_responsable_du_devis, "deja@exemple.fr")

	def test_override_commande_appelle_lorigine_puis_copie(self):
		self.valeurs[("Sales Order", "SO-1", "custom_responsable_du_devis")] = "commande@exemple.fr"
		appel = {}

		def original(candidats, source_name, target_doc, args, ignore_permissions):
			appel["source"] = source_name
			appel["candidats"] = candidats
			return SimpleNamespace(custom_responsable_du_devis=None)

		from vt_internal.vt_internal import responsable_devis as module

		origine = module._appeler_original
		module._appeler_original = original
		try:
			facture = make_sales_invoice_depuis_commande("SO-1", ignore_permissions=True)
		finally:
			module._appeler_original = origine
		self.assertEqual(appel["source"], "SO-1")
		self.assertIn("sales_order.mapper.make_sales_invoice", appel["candidats"][0])
		self.assertEqual(facture.custom_responsable_du_devis, "commande@exemple.fr")

	def test_override_bon_de_livraison_prend_le_devis_de_la_ligne(self):
		self.valeurs[("Sales Order Item", "SOI-1")] = {
			"prevdoc_docname": "DEV-1",
			"prevdoc_doctype": "Quotation",
		}
		self.valeurs[("Quotation", "DEV-1", "custom_responsable_du_devis")] = "devis@exemple.fr"
		self.valeurs[("Sales Order", "SO-1", "custom_responsable_du_devis")] = "commande@exemple.fr"

		def original(*_args, **_kwargs):
			return SimpleNamespace(
				custom_responsable_du_devis=None,
				items=[_ligne(so_detail="SOI-1", sales_order="SO-1")],
				project=None,
			)

		from vt_internal.vt_internal import responsable_devis as module

		origine = module._appeler_original
		module._appeler_original = original
		try:
			facture = make_sales_invoice_depuis_bon_de_livraison("DN-1")
		finally:
			module._appeler_original = origine
		self.assertEqual(facture.custom_responsable_du_devis, "devis@exemple.fr")


class TestValidate(_Base):
	def test_validate_remplit_le_champ_vide(self):
		self.valeurs[("Sales Order Item", "SOI-1")] = {
			"prevdoc_docname": "DEV-1",
			"prevdoc_doctype": "Quotation",
		}
		self.valeurs[("Quotation", "DEV-1", "custom_responsable_du_devis")] = "devis@exemple.fr"
		self.valeurs[("Item", "VERRE", "custom_pose_vt")] = 0
		doc = SimpleNamespace(
			company="Vision d'O",
			custom_type_de_projet=None,
			custom_compte_de_produit=None,
			custom_insurance=0,
			is_down_payment_invoice=0,
			custom_responsable_du_devis=None,
			items=[_ligne(so_detail="SOI-1", sales_order="SO-1")],
			packed_items=[],
			project=None,
		)
		evenements_facture.validate(doc)
		self.assertEqual(doc.custom_responsable_du_devis, "devis@exemple.fr")
		self.assertEqual(doc.naming_series, "FV/VO-.FY.")


class TestFixture(unittest.TestCase):
	def test_champ_facture_dans_le_module_verre_et_transparence(self):
		docs = json.loads((APP_ROOT / "fixtures" / "custom_field.json").read_text(encoding="utf-8"))
		champ = next(doc for doc in docs if doc["name"] == "Sales Invoice-custom_responsable_du_devis")
		self.assertEqual(champ["dt"], "Sales Invoice")
		self.assertEqual(champ["fieldname"], "custom_responsable_du_devis")
		self.assertEqual(champ["fieldtype"], "Link")
		self.assertEqual(champ["options"], "User")
		self.assertEqual(champ["label"], "Responsable du devis")
		self.assertEqual(champ["module"], "Verre et Transparence")
		self.assertEqual(champ["no_copy"], 0)
		self.assertEqual(champ["allow_on_submit"], 1)
		self.assertIsNone(champ["fetch_from"])
		hooks = (APP_ROOT / "hooks.py").read_text(encoding="utf-8")
		self.assertIn('"Sales Invoice-custom_responsable_du_devis"', hooks)
		self.assertIn(
			"erpnext.selling.doctype.sales_order.mapper.make_sales_invoice",
			hooks,
		)
		self.assertIn(
			"erpnext.stock.doctype.delivery_note.mapper.make_sales_invoice",
			hooks,
		)


class TestPatch(unittest.TestCase):
	def test_requete_ne_repost_pas_et_cible_les_facture_validees(self):
		requete = REQUETE_RATTRAPAGE
		self.assertIn("si.docstatus = 1", requete)
		self.assertIn("si.posting_date >= '2026-01-01'", requete)
		self.assertIn("COALESCE(si.custom_responsable_du_devis, '') = ''", requete)
		self.assertIn("r.resp IS NOT NULL", requete)
		self.assertNotIn("modified", requete.lower())
		self.assertNotIn("repost", requete.lower())
		self.assertIn("MAX(NULLIF(q.custom_responsable_du_devis, ''))", requete)
		self.assertIn("MAX(NULLIF(so.custom_responsable_du_devis, ''))", requete)

	def test_execute_met_a_jour_sans_repasser_par_le_document(self):
		frappe.db.has_column = MagicMock(return_value=True)
		frappe.db.sql = MagicMock()
		executer_patch()
		frappe.db.sql.assert_called_once()
		self.assertIs(frappe.db.sql.call_args[0][0], REQUETE_RATTRAPAGE)

	def test_execute_ignore_si_la_colonne_manque(self):
		frappe.db.has_column = MagicMock(return_value=False)
		frappe.db.sql = MagicMock()
		executer_patch()
		frappe.db.sql.assert_not_called()

	def test_simulation_le_devis_prime_et_les_brouillons_restent_vides(self):
		# Même agrégat que la requête (MAX devis, puis MAX commande),
		# filtré comme le WHERE : validée, depuis le 01/01/2026, champ vide.
		conn = sqlite3.connect(":memory:")
		conn.executescript(
			"""
			CREATE TABLE si (
				name TEXT, docstatus INT, posting_date TEXT,
				custom_responsable_du_devis TEXT
			);
			CREATE TABLE sii (parent TEXT, so_detail TEXT, sales_order TEXT);
			CREATE TABLE soi (name TEXT, prevdoc_docname TEXT);
			CREATE TABLE q (name TEXT, custom_responsable_du_devis TEXT);
			CREATE TABLE so (name TEXT, custom_responsable_du_devis TEXT);
			"""
		)
		conn.executemany(
			"INSERT INTO si VALUES (?, ?, ?, ?)",
			[
				("SI-CONFLIT", 1, "2026-03-01", ""),
				("SI-COMMANDE", 1, "2026-02-01", None),
				("SI-DEJA", 1, "2026-02-01", "deja@exemple.fr"),
				("SI-BROUILLON", 0, "2026-04-01", ""),
				("SI-ANCIENNE", 1, "2025-12-15", ""),
				("SI-SANS-SOURCE", 1, "2026-05-01", ""),
			],
		)
		conn.executemany(
			"INSERT INTO sii VALUES (?, ?, ?)",
			[
				("SI-CONFLIT", "SOI-1", "SO-1"),
				("SI-COMMANDE", "SOI-2", "SO-2"),
				("SI-DEJA", "SOI-1", "SO-1"),
				("SI-BROUILLON", "SOI-1", "SO-1"),
				("SI-ANCIENNE", "SOI-1", "SO-1"),
				("SI-SANS-SOURCE", "SOI-3", "SO-3"),
			],
		)
		conn.executemany("INSERT INTO soi VALUES (?, ?)", [("SOI-1", "DEV-1"), ("SOI-2", "DEV-2")])
		conn.executemany(
			"INSERT INTO q VALUES (?, ?)",
			[("DEV-1", "devis@exemple.fr"), ("DEV-2", "")],
		)
		conn.executemany(
			"INSERT INTO so VALUES (?, ?)",
			[
				("SO-1", "commande@exemple.fr"),
				("SO-2", "commande-seule@exemple.fr"),
				("SO-3", ""),
			],
		)
		conn.execute(
			"""
			UPDATE si
			SET custom_responsable_du_devis = r.resp
			FROM (
				SELECT sii.parent AS parent,
					COALESCE(
						MAX(NULLIF(q.custom_responsable_du_devis, '')),
						MAX(NULLIF(so.custom_responsable_du_devis, ''))
					) AS resp
				FROM sii
				LEFT JOIN soi ON soi.name = sii.so_detail
				LEFT JOIN q ON q.name = soi.prevdoc_docname
				LEFT JOIN so ON so.name = sii.sales_order
				GROUP BY sii.parent
			) r
			WHERE r.parent = si.name
				AND si.docstatus = 1
				AND si.posting_date >= '2026-01-01'
				AND COALESCE(si.custom_responsable_du_devis, '') = ''
				AND r.resp IS NOT NULL
			"""
		)
		remplis = dict(conn.execute("SELECT name, custom_responsable_du_devis FROM si"))
		self.assertEqual(remplis["SI-CONFLIT"], "devis@exemple.fr")
		self.assertEqual(remplis["SI-COMMANDE"], "commande-seule@exemple.fr")
		self.assertEqual(remplis["SI-DEJA"], "deja@exemple.fr")
		self.assertEqual(remplis["SI-BROUILLON"], "")
		self.assertEqual(remplis["SI-ANCIENNE"], "")
		self.assertIn(remplis["SI-SANS-SOURCE"], (None, ""))
		conn.close()
