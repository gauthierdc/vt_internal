"""Origine du devis (UTM Source) et du client.

Le champ standard ``Quotation.utm_source`` est réutilisé tel quel. On ne
réactive pas « Enable UTM » : la section ``utm_analytics_section`` reste
masquée sur les autres documents.

Un Property Setter ``insert_after`` n'est pas appliqué aux champs standard.
L'ordre affiché passe par le Property Setter de DocType ``field_order``.
Cet ordre dépend des champs personnalisés déjà présents sur le site
(``custom_business_introducer`` n'est pas dans l'app), donc il est recalculé
à la migration à partir du meta courant, et pas figé dans un fixture.
"""

from __future__ import annotations

import json

RECURRENT_SOURCE = "Récurrent"
RECURRENT_CUSTOMER_STATUSES = frozenset({"Récurrent", "En compte"})
UTM_SOURCE_FIELD = "utm_source"
INTRODUCER_FIELD = "custom_business_introducer"
FIELD_ORDER_SETTER = "Quotation-main-field_order"


def utm_source_for_customer(internal_status, origine):
	"""Valeur à copier sur le devis, ou None pour ne rien écrire.

	« Récurrent » et « En compte » forcent la source Récurrent.
	« Prescripteur » n'est pas dans ce cas : on copie ``custom_origine``
	si elle est renseignée, sinon on laisse le devis vide.
	"""
	if internal_status in RECURRENT_CUSTOMER_STATUSES:
		return RECURRENT_SOURCE
	if origine:
		return origine
	return None


def move_field_after(fieldnames, fieldname, after):
	"""Place ``fieldname`` juste après ``after``.

	Retourne None si l'un des deux champs est absent. Retourne une nouvelle
	liste, identique à l'entrée quand le champ est déjà au bon endroit.
	"""
	if fieldname not in fieldnames or after not in fieldnames:
		return None
	order = list(fieldnames)
	if order.index(fieldname) == order.index(after) + 1:
		return order
	order.pop(order.index(fieldname))
	order.insert(order.index(after) + 1, fieldname)
	return order


def set_quotation_utm_source(doc):
	"""Renseigne ``utm_source`` s'il est vide. N'écrase jamais une valeur posée."""
	import frappe

	if doc.get(UTM_SOURCE_FIELD):
		return
	if doc.get("quotation_to") != "Customer" or not doc.get("party_name"):
		return

	fields = [
		field
		for field in ("custom_internal_status", "custom_origine")
		if frappe.db.has_column("Customer", field)
	]
	if not fields:
		return

	values = frappe.db.get_value("Customer", doc.party_name, fields, as_dict=True)
	if not values:
		return

	source = utm_source_for_customer(
		values.get("custom_internal_status"),
		values.get("custom_origine"),
	)
	if source:
		doc.utm_source = source


def ensure_recurrent_utm_source():
	"""Crée l'UTM Source « Récurrent » s'il n'existe pas. Ne modifie pas l'existant."""
	import frappe

	if not frappe.db.exists("DocType", "UTM Source"):
		return
	if frappe.db.exists("UTM Source", RECURRENT_SOURCE):
		return

	doc = frappe.new_doc("UTM Source")
	if doc.meta.has_field("slug") and not frappe.db.exists("UTM Source", {"slug": "recurrent"}):
		doc.slug = "recurrent"
	doc.insert(ignore_permissions=True, set_name=RECURRENT_SOURCE)


def ensure_quotation_utm_source_layout():
	"""Décale ``utm_source`` juste après ``custom_business_introducer``.

	N'écrit le Property Setter que si la position change, pour ne pas
	toucher ``modified`` à chaque migration.
	"""
	import frappe

	if not frappe.db.exists("DocType", "Quotation"):
		return

	frappe.clear_cache(doctype="Quotation")
	meta = frappe.get_meta("Quotation")
	fieldnames = [df.fieldname for df in meta.fields]
	new_order = move_field_after(fieldnames, UTM_SOURCE_FIELD, INTRODUCER_FIELD)
	if not new_order or new_order == fieldnames:
		return

	_write_field_order(new_order)
	frappe.clear_cache(doctype="Quotation")


def _write_field_order(order):
	import frappe
	from frappe.custom.doctype.property_setter.property_setter import make_property_setter

	value = json.dumps(order, ensure_ascii=False)
	kwargs = {
		"for_doctype": True,
		"validate_fields_for_doctype": False,
		"is_system_generated": False,
	}
	try:
		make_property_setter("Quotation", None, "field_order", value, "Data", **kwargs)
	except TypeError:
		kwargs.pop("is_system_generated", None)
		try:
			make_property_setter("Quotation", None, "field_order", value, "Data", **kwargs)
		except TypeError:
			kwargs.pop("validate_fields_for_doctype", None)
			make_property_setter("Quotation", None, "field_order", value, "Data", **kwargs)


def after_migrate():
	"""Idempotent : source Récurrent + position du champ sur le devis."""
	ensure_recurrent_utm_source()
	ensure_quotation_utm_source_layout()
