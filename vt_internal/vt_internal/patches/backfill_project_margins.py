"""Crée les champs Marges sur Project et calcule les projets existants.

Les champs sont aussi dans custom/project.json (sync_on_migrate), mais cette
synchro a lieu après les patches post_model_sync. On les crée ici pour pouvoir
écrire les valeurs dans la foulée. Le patch est idempotent.
"""

import frappe

from vt_internal.vt_internal.utils.project_margin_fields import MARGIN_FIELDS

_FIELD_KEYS = (
	"fieldname",
	"label",
	"fieldtype",
	"insert_after",
	"options",
	"read_only",
	"no_copy",
	"precision",
	"description",
	"collapsible",
	"translatable",
	"hidden",
	"allow_on_submit",
	"non_negative",
)


def _field_dicts():
	fields = []
	for spec in MARGIN_FIELDS:
		field = {key: spec[key] for key in _FIELD_KEYS if key in spec and spec[key] not in (None, "")}
		# La précision "0" / "2" est significative ; un libellé de colonne vide aussi.
		if spec.get("fieldtype") == "Column Break":
			field["label"] = spec.get("label") or ""
		if "precision" in spec:
			field["precision"] = spec["precision"]
		fields.append(field)
	return fields


def ensure_margin_fields():
	if not frappe.db.exists("DocType", "Project"):
		return
	from frappe.custom.doctype.custom_field.custom_field import create_custom_fields

	custom_fields = {"Project": _field_dicts()}
	try:
		create_custom_fields(custom_fields, ignore_validate=True, update=True)
	except TypeError:
		create_custom_fields(custom_fields, ignore_validate=True)


def execute():
	ensure_margin_fields()
	if not frappe.db.has_column("Project", "custom_vente_theorique"):
		return
	from vt_internal.vt_internal.utils.project_margins import backfill_all_project_margins

	backfill_all_project_margins()
