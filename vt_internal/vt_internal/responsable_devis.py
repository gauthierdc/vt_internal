"""Responsable du devis sur les factures de vente.

Le mapper Frappe (``map_fields``) recopie un champ seulement lorsque le
document source porte le même nom et que ce champ n'est pas ``no_copy``.
Les acomptes passent par ``payment_link_from_sales_order`` : ``make_sales_invoice``
copie l'en-tête de la commande, puis les lignes sont remplacées. Le
responsable reste donc sur l'acompte.

Les factures finales et de solde ne passent pas par cette fonction. Le bouton
standard et le bon de livraison s'appuient sur le mapper Dokos. Le bon de
livraison n'a pas ``custom_responsable_du_devis`` : rien n'est recopié sur
l'en-tête, seules ``so_detail`` et ``sales_order`` le sont sur les lignes.
Le Custom Field de la facture, recréé hors du module « Verre et Transparence »
et sans ``fetch_from``, ne rattrape plus la valeur.

On la pose explicitement, sans jamais écraser une saisie déjà présente.
"""

from __future__ import annotations

import importlib
import inspect

import frappe

CHAMP = "custom_responsable_du_devis"

# Le bureau appelle ces chemins. L'override ne remplace que la résolution
# whitelist : l'import Python reste la fonction Dokos d'origine.
_MAKE_DEPUIS_COMMANDE = (
	"erpnext.selling.doctype.sales_order.mapper.make_sales_invoice",
	"erpnext.selling.doctype.sales_order.sales_order.make_sales_invoice",
)
_MAKE_DEPUIS_BON = (
	"erpnext.stock.doctype.delivery_note.mapper.make_sales_invoice",
	"erpnext.stock.doctype.delivery_note.delivery_note.make_sales_invoice",
)


def valeur_responsable(valeur):
	"""Texte non vide, ou None."""
	if valeur is None:
		return None
	texte = str(valeur).strip()
	return texte or None


def _lire(ligne, champ):
	if ligne is None:
		return None
	if isinstance(ligne, dict):
		return ligne.get(champ)
	return getattr(ligne, champ, None)


def _ecrire(doc, valeur):
	if isinstance(doc, dict):
		doc[CHAMP] = valeur
	else:
		setattr(doc, CHAMP, valeur)


def _deja_saisi(doc):
	return valeur_responsable(_lire(doc, CHAMP))


def _valeur_document(doctype, name):
	if not name:
		return None
	return valeur_responsable(frappe.db.get_value(doctype, name, CHAMP))


def responsable_depuis_ligne_commande(so_detail):
	"""Devis d'origine : Sales Order Item.prevdoc_docname, via so_detail."""
	if not so_detail:
		return None
	ligne = frappe.db.get_value(
		"Sales Order Item",
		so_detail,
		["prevdoc_docname", "prevdoc_doctype"],
		as_dict=True,
	)
	if not ligne:
		return None
	devis = _lire(ligne, "prevdoc_docname")
	type_doc = _lire(ligne, "prevdoc_doctype")
	if not devis or (type_doc and type_doc != "Quotation"):
		return None
	return _valeur_document("Quotation", devis)


def responsable_de_la_commande(sales_order):
	return _valeur_document("Sales Order", sales_order)


def responsable_devis_lie_a_la_commande(sales_order):
	"""Premier devis lié aux lignes de la commande qui a un responsable."""
	if not sales_order:
		return None
	lignes = frappe.get_all(
		"Sales Order Item",
		filters={"parent": sales_order},
		fields=["prevdoc_docname", "prevdoc_doctype"],
		order_by="idx asc",
		limit_page_length=500,
		as_dict=True,
	)
	for ligne in lignes or []:
		devis = _lire(ligne, "prevdoc_docname")
		type_doc = _lire(ligne, "prevdoc_doctype")
		if not devis or (type_doc and type_doc != "Quotation"):
			continue
		responsable = _valeur_document("Quotation", devis)
		if responsable:
			return responsable
	return None


def responsable_pour_commande(sales_order):
	"""Création depuis la commande : la commande, sinon le devis d'origine."""
	return responsable_de_la_commande(sales_order) or responsable_devis_lie_a_la_commande(sales_order)


def responsable_depuis_projet(project):
	"""Commande pointée par le projet, sinon commande dont le projet est celui-ci."""
	if not project:
		return None
	liee = frappe.db.get_value("Project", project, "sales_order")
	responsable = responsable_de_la_commande(liee)
	if responsable:
		return responsable
	commandes = frappe.get_all(
		"Sales Order",
		filters={"project": project, "docstatus": ["!=", 2]},
		fields=["name", CHAMP],
		order_by="docstatus desc, modified desc",
		limit_page_length=20,
		as_dict=True,
	)
	for commande in commandes or []:
		responsable = valeur_responsable(_lire(commande, CHAMP))
		if responsable:
			return responsable
	return None


def premiere_ligne_liee(doc):
	"""Première ligne qui pointe une commande (so_detail ou sales_order)."""
	for ligne in _lire(doc, "items") or []:
		if _lire(ligne, "so_detail") or _lire(ligne, "sales_order"):
			return ligne
	return None


def renseigner_responsable_du_devis(doc):
	"""Filet de sécurité. Ne remplit le champ que s'il est vide.

	Ordre : devis de la première ligne liée, puis sa commande, puis la
	commande liée au projet.
	"""
	if doc is None or _deja_saisi(doc):
		return doc
	ligne = premiere_ligne_liee(doc)
	responsable = None
	if ligne is not None:
		responsable = responsable_depuis_ligne_commande(_lire(ligne, "so_detail"))
		if not responsable:
			responsable = responsable_de_la_commande(_lire(ligne, "sales_order"))
	if not responsable:
		responsable = responsable_depuis_projet(_lire(doc, "project"))
	if responsable:
		_ecrire(doc, responsable)
	return doc


def appliquer_responsable_depuis_commande(facture, sales_order):
	"""Pose le responsable de la commande si la facture ne l'a pas déjà."""
	if facture is None or _deja_saisi(facture):
		return facture
	responsable = responsable_pour_commande(sales_order)
	if responsable:
		_ecrire(facture, responsable)
	return facture


def _charger(chemin):
	module_name, func_name = chemin.rsplit(".", 1)
	module = importlib.import_module(module_name)
	return getattr(module, func_name)


def _appeler_original(candidats, source_name, target_doc, args, ignore_permissions):
	derniere_erreur = None
	for chemin in candidats:
		try:
			original = _charger(chemin)
		except (ImportError, AttributeError) as exc:
			derniere_erreur = exc
			continue
		signature = inspect.signature(original)
		parametres = signature.parameters
		kwargs = {}
		if "target_doc" in parametres:
			kwargs["target_doc"] = target_doc
		if "args" in parametres:
			kwargs["args"] = args
		if "ignore_permissions" in parametres:
			kwargs["ignore_permissions"] = ignore_permissions
		return original(source_name, **kwargs)
	raise ImportError("make_sales_invoice introuvable") from derniere_erreur


def _exposer(fn):
	"""``@frappe.whitelist`` sur le site, no-op si frappe est un double de test."""
	decorateur = getattr(frappe, "whitelist", None)
	if decorateur is None or type(decorateur).__name__ == "MagicMock":
		return fn
	return decorateur()(fn)


@_exposer
def make_sales_invoice_depuis_commande(
	source_name, target_doc=None, args=None, ignore_permissions=False
):
	"""Override du mapper commande → facture. Copie le responsable s'il est vide."""
	facture = _appeler_original(
		_MAKE_DEPUIS_COMMANDE, source_name, target_doc, args, ignore_permissions
	)
	return appliquer_responsable_depuis_commande(facture, source_name)


@_exposer
def make_sales_invoice_depuis_bon_de_livraison(
	source_name, target_doc=None, args=None, ignore_permissions=False
):
	"""Override du mapper bon de livraison → facture.

	Le bon n'a pas le champ : on le reprend de la ligne (devis, puis commande).
	"""
	facture = _appeler_original(
		_MAKE_DEPUIS_BON, source_name, target_doc, args, ignore_permissions
	)
	return renseigner_responsable_du_devis(facture)
