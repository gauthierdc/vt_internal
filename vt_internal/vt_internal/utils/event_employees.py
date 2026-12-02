"""Assignation multi-employés sur Event (Option A).

Un Event reste **un** document. Les employés sont une table enfant
(`Event Employee` / `custom_event_employees`). L'ancien Link
`custom_employé` n'est plus une source d'écriture : on le lit en repli
seulement si la table enfant est vide, puis on le vide (migrate + validate).

Règle de couleur (documentée) :
- `Event.color` canonique : véhicule gagne si `custom_vehicle` est posé ;
  sinon couleur du premier employé ; sinon jaune `#FFEE00`.
- Blocs calendrier (affichage seulement) : couleur de **cet** employé,
  même si un véhicule est rattaché.
"""

from __future__ import annotations

import re

DEFAULT_EVENT_COLOR = "#FFEE00"
EVENT_EMPLOYEE_DOCTYPE = "Event Employee"
EVENT_EMPLOYEE_FIELD = "custom_event_employees"
LEGACY_EMPLOYEE_FIELD = "custom_employé"

# Fragment SQL : l'Event est assigné à %(employee)s (table enfant, sinon Link).
# `event_alias` = alias de `tabEvent` (ex. "e" ou "`tabEvent`").
EVENT_ASSIGNED_TO_EMPLOYEE_SQL = """(
	EXISTS (
		SELECT 1 FROM `tabEvent Employee` ee
		WHERE ee.parent = {event}.name
		  AND ee.parenttype = 'Event'
		  AND ee.employee = %(employee)s
	)
	OR (
		{event}.`custom_employé` = %(employee)s
		AND NOT EXISTS (
			SELECT 1 FROM `tabEvent Employee` ee2
			WHERE ee2.parent = {event}.name
			  AND ee2.parenttype = 'Event'
		)
	)
)"""


def child_table_ready():
	"""True si la table enfant existe (après migrate / sync DocType)."""
	try:
		import frappe

		return bool(frappe.db.table_exists(EVENT_EMPLOYEE_DOCTYPE))
	except Exception:
		return False


def _legacy_employee(obj):
	if obj is None:
		return ""
	if isinstance(obj, dict):
		return (obj.get(LEGACY_EMPLOYEE_FIELD) or "").strip()
	return (getattr(obj, LEGACY_EMPLOYEE_FIELD, None) or "").strip()


def _row_employee(row):
	if isinstance(row, dict):
		return (row.get("employee") or "").strip()
	return (getattr(row, "employee", None) or "").strip()


def employee_ids_from_rows(rows, legacy=None):
	"""IDs uniques dans l'ordre : lignes enfant, sinon Link déprécié."""
	ids = []
	seen = set()
	for row in rows or []:
		emp = _row_employee(row)
		if not emp or emp in seen:
			continue
		seen.add(emp)
		ids.append(emp)
	if ids:
		return ids
	legacy_id = (legacy or "").strip()
	return [legacy_id] if legacy_id else []


def get_event_employee_ids(doc):
	"""Employés assignés à un Event (doc Frappe ou dict)."""
	if not doc:
		return []
	rows = None
	if isinstance(doc, dict):
		rows = doc.get(EVENT_EMPLOYEE_FIELD)
	else:
		if hasattr(doc, "meta") and doc.meta.has_field(EVENT_EMPLOYEE_FIELD):
			rows = doc.get(EVENT_EMPLOYEE_FIELD)
		else:
			rows = getattr(doc, EVENT_EMPLOYEE_FIELD, None)
	return employee_ids_from_rows(rows, legacy=_legacy_employee(doc))


def _append_employee(doc, employee):
	row = {"employee": employee}
	if hasattr(doc, "append"):
		doc.append(EVENT_EMPLOYEE_FIELD, row)
		return
	rows = list(doc.get(EVENT_EMPLOYEE_FIELD) or [])
	rows.append(row)
	if isinstance(doc, dict):
		doc[EVENT_EMPLOYEE_FIELD] = rows


def _clear_legacy_employee(doc):
	"""Vide le Link déprécié : la table enfant est seule source de vérité."""
	if not doc:
		return
	if isinstance(doc, dict):
		doc[LEGACY_EMPLOYEE_FIELD] = None
		return
	if hasattr(doc, "meta") and not doc.meta.has_field(LEGACY_EMPLOYEE_FIELD):
		return
	if hasattr(doc, "set"):
		doc.set(LEGACY_EMPLOYEE_FIELD, None)
	else:
		setattr(doc, LEGACY_EMPLOYEE_FIELD, None)


def absorb_legacy_employee(doc):
	"""Repli old-client : n'absorbe `custom_employé` que si la table est vide.

	Dès qu'il y a au moins une ligne enfant, on ne réinjecte jamais le Link
	(sinon on ne peut plus retirer l'employé d'origine ni passer « Sans employé »).
	Dans tous les cas on vide le Link après traitement.
	"""
	if not doc:
		return
	if hasattr(doc, "meta") and not doc.meta.has_field(EVENT_EMPLOYEE_FIELD):
		return
	ids = employee_ids_from_rows(doc.get(EVENT_EMPLOYEE_FIELD))
	if ids:
		_clear_legacy_employee(doc)
		return
	legacy = _legacy_employee(doc)
	if legacy:
		_append_employee(doc, legacy)
	_clear_legacy_employee(doc)


def dedupe_employee_rows(doc):
	"""Supprime les lignes vides / doublons (premier idx conservé)."""
	if not doc:
		return
	if hasattr(doc, "meta") and not doc.meta.has_field(EVENT_EMPLOYEE_FIELD):
		return
	table = doc.get(EVENT_EMPLOYEE_FIELD)
	if not table:
		return
	seen = set()
	to_remove = []
	for row in list(table):
		emp = _row_employee(row)
		if not emp or emp in seen:
			to_remove.append(row)
		else:
			seen.add(emp)
	for row in to_remove:
		if hasattr(doc, "remove"):
			doc.remove(row)
		else:
			table.remove(row)


def first_employee_id(doc):
	ids = get_event_employee_ids(doc)
	return ids[0] if ids else ""


def resolve_canonical_color(vehicle_color, employee_colors):
	"""Couleur stockée sur Event.color.

	Véhicule gagne s'il a une couleur ; sinon premier employé ; sinon jaune.
	"""
	if vehicle_color:
		return vehicle_color
	for color in employee_colors or []:
		if color:
			return color
	return DEFAULT_EVENT_COLOR


def calendar_instance_id(event_name, starts_on, employee):
	"""Id FullCalendar unique (le `name` Event reste celui du document)."""
	start = str(starts_on or "")
	emp = (employee or "").strip() or "_"
	return f"{event_name}::{start}::{emp}"


def event_doc_name(value):
	"""Vrai nom du document Event — jamais l'id d'instance FullCalendar.

	Après le split multi-employés, FullCalendar utilise
	``EV02793::2026-10-12 09:15:00::Elmedhi Chaoui`` comme ``event.id``.
	Toute ouverture / édition / href doit revenir à ``EV02793``.
	"""
	if value is None:
		return ""
	text = str(value).strip()
	if not text:
		return ""
	if "%" in text:
		from urllib.parse import unquote

		text = unquote(text)
	if "/" in text:
		text = text.rstrip("/").split("/")[-1]
		if "%" in text:
			from urllib.parse import unquote

			text = unquote(text)
	return text.split("::", 1)[0]


def annotate_calendar_events(events, employees_by_event, employee_colors=None, only_employees=None):
	"""Un Event (ou une occurrence) = un item calendrier.

	Le calendrier Dokos déduplique par `name` et ouvre le popover sur cet id.
	Dupliquer une ligne par employé superpose les blocs et casse le filtre.

	`only_employees` : ids du filtre. L'événement est ignoré s'il n'est
	assigné à aucun d'eux. S'il n'en reste qu'un, la couleur du bloc est
	celle de cet employé. Sinon on garde `Event.color`.
	"""
	employee_colors = employee_colors or {}
	only = None
	if only_employees is not None:
		only = {(emp or "").strip() for emp in only_employees if (emp or "").strip()}
	result = []
	for event in events or []:
		item = event.copy() if hasattr(event, "copy") else dict(event)
		name = item.get("name")
		legacy = (item.get(LEGACY_EMPLOYEE_FIELD) or "").strip()
		emps = list(employees_by_event.get(name) or [])
		if not emps and legacy:
			emps = [legacy]
		if only is not None:
			emps = [emp for emp in emps if emp in only]
			if not emps:
				continue
		item["vt_employees"] = list(emps)
		item[LEGACY_EMPLOYEE_FIELD] = emps[0] if emps else ""
		if len(emps) == 1:
			color = employee_colors.get(emps[0])
			if color:
				item["color"] = color
		item.pop("calendar_instance_id", None)
		result.append(item)
	return result


def dedupe_event_rows(events):
	"""Une ligne SQL par Event. Un JOIN enfant (filtre) répète le parent."""
	seen = set()
	result = []
	for event in events or []:
		name = event.get("name") if hasattr(event, "get") else None
		if name:
			if name in seen:
				continue
			seen.add(name)
		result.append(event)
	return result


_EMPLOYEE_FILTER_FIELDS = {"custom_employé", "custom_employe", "custom_employee"}
_SAFE_FIELD = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def _parse_json_like(value):
	if not isinstance(value, str):
		return value
	import json

	try:
		return json.loads(value)
	except Exception:
		return value


def descendant_employee_ids(root, descendants, inclusive=True):
	"""Racine + descendants, sans doublon. `descendants` vient du nested set."""
	root = (root or "").strip()
	names = []
	for item in descendants or []:
		text = (item or "").strip() if isinstance(item, str) else str(item or "").strip()
		if text and text != root and text not in names:
			names.append(text)
	if inclusive and root:
		return [root] + names
	return names


def _ids_from_employee_op(operator, value, expand_descendants=None):
	"""Ids pour `=` / `in` / `descendants of (inclusive)`.

	None si l'opérateur n'est pas un filtre d'égalité (on le laisse à Frappe).
	`expand_descendants(root, inclusive)` résout l'arbre Employee. Sans lui,
	la forme inclusive retombe sur la racine seule.
	"""
	op = str(operator or "").lower().strip()
	if op == "=":
		text = str(value).strip() if value is not None else ""
		return [text] if text else []
	if op == "in":
		if isinstance(value, str):
			value = [part.strip() for part in value.split(",") if part.strip()]
		if not isinstance(value, (list, tuple)):
			return []
		return [str(part).strip() for part in value if str(part).strip()]
	if op in ("descendants of", "descendants of (inclusive)"):
		text = str(value).strip() if value is not None else ""
		if not text:
			return []
		inclusive = "inclusive" in op
		if expand_descendants:
			return [emp for emp in expand_descendants(text, inclusive) if emp]
		return [text] if inclusive else []
	return None


def _employee_filter_parts(row):
	"""(operator, value) si la ligne filtre un employé, sinon None."""
	if isinstance(row, dict):
		fieldname = row.get("fieldname")
		doctype = row.get("doctype")
		if fieldname in _EMPLOYEE_FILTER_FIELDS or (
			fieldname == "employee" and doctype in ("Event Employee", "event employee")
		):
			return row.get("operator"), row.get("value")
		return None
	if not isinstance(row, (list, tuple)):
		return None
	if len(row) >= 4 and row[1] in _EMPLOYEE_FILTER_FIELDS:
		return row[2], row[3]
	if len(row) >= 4 and row[0] in ("Event Employee", "event employee") and row[1] == "employee":
		return row[2], row[3]
	if len(row) >= 3 and row[0] in _EMPLOYEE_FILTER_FIELDS:
		return row[1], row[2]
	return None


def partition_employee_filters(filters, expand_descendants=None):
	"""Sépare le filtre employé du reste envoyé par le calendrier.

	Retourne `(employee_ids, remaining)`.
	`employee_ids` est None s'il n'y a pas de filtre employé.
	Une liste (éventuellement vide) veut dire que le filtre est posé :
	le Link `custom_employé` est vidé depuis la table enfant, donc le
	comparer en SQL ne renvoie plus les événements.
	"""
	filters = _parse_json_like(filters)
	if filters in (None, "", [], {}, ()):
		return None, None
	if isinstance(filters, dict):
		remaining = {}
		ids = None
		for fieldname, value in filters.items():
			if fieldname not in _EMPLOYEE_FILTER_FIELDS:
				remaining[fieldname] = value
				continue
			if isinstance(value, (list, tuple)) and value and str(value[0]).lower().strip() in (
				"=",
				"in",
				"!=",
				"not in",
				"descendants of",
				"descendants of (inclusive)",
			):
				found = _ids_from_employee_op(
					value[0], value[1] if len(value) > 1 else None, expand_descendants
				)
			else:
				found = _ids_from_employee_op("=", value, expand_descendants)
			if found is None:
				remaining[fieldname] = value
				continue
			ids = found if ids is None else [emp for emp in ids if emp in found]
		return ids, (remaining or None)
	if not isinstance(filters, (list, tuple)):
		return None, filters
	remaining = []
	ids = None
	for row in filters:
		parts = _employee_filter_parts(row)
		if parts is None:
			remaining.append(list(row) if isinstance(row, tuple) else row)
			continue
		found = _ids_from_employee_op(parts[0], parts[1], expand_descendants)
		if found is None:
			remaining.append(list(row) if isinstance(row, tuple) else row)
			continue
		ids = found if ids is None else [emp for emp in ids if emp in found]
	return ids, (remaining or None)


def extra_event_columns(field_map, fields, base_fields, known_fields):
	"""Colonnes de `field_map` / `fields` à ajouter au SELECT, sans doublon.

	Le calendrier Dokos envoie `field_map` (et la liste `fields` des colonnes
	d'aperçu). On n'ajoute qu'un vrai champ Event, pas déjà sélectionné :
	répéter `custom_employé` ou interpoler une valeur quelconque casse la requête.
	"""
	if not known_fields:
		return []
	base = set(base_fields or [])
	names = []
	parsed = _parse_json_like(field_map)
	if isinstance(parsed, dict):
		names.extend(parsed.values())
	parsed_fields = _parse_json_like(fields)
	if isinstance(parsed_fields, (list, tuple)):
		names.extend(parsed_fields)
	extra = []
	seen = set()
	for name in names:
		if not isinstance(name, str) or name in base or name in seen:
			continue
		if not _SAFE_FIELD.match(name) or name not in known_fields:
			continue
		seen.add(name)
		extra.append(name)
	return extra


def assigned_to_any_sql(employee_ids, event_alias="`tabEvent`"):
	"""Clause paramétrée : l'Event est assigné à l'un des employés.

	La valeur n'est jamais interpolée dans le SQL (un nom du type O'Hara
	resterait un paramètre).
	"""
	ids = []
	for emp in employee_ids or []:
		text = (emp or "").strip()
		if text and text not in ids:
			ids.append(text)
	if not ids:
		return " AND 1=0", {}
	clauses = []
	params = {}
	for index, emp in enumerate(ids):
		key = f"vt_cal_emp_{index}"
		params[key] = emp
		clauses.append(
			EVENT_ASSIGNED_TO_EMPLOYEE_SQL.format(event=event_alias).replace("%(employee)s", f"%({key})s")
		)
	return " AND (" + " OR ".join(clauses) + ")", params


def expand_calendar_events(events, employees_by_event, employee_colors=None):
	"""Duplique chaque Event en N items d'affichage (1 par employé).

	Conservé pour les appelants qui veulent encore une ligne par employé.
	Le calendrier Desk rappelle `expand_calendar_events` (un bloc par employé).

	`employees_by_event` : {event_name: [employee_id, ...]}.
	Sans employé (ni table, ni Link) → un item « Sans employé ».
	La couleur de chaque item = couleur de cet employé (pas le véhicule).
	"""
	employee_colors = employee_colors or {}
	result = []
	for event in events or []:
		if isinstance(event, dict):
			name = event.get("name")
			legacy = (event.get(LEGACY_EMPLOYEE_FIELD) or "").strip()
			starts_on = event.get("starts_on")
		else:
			name = event.get("name")
			legacy = (event.get(LEGACY_EMPLOYEE_FIELD) or "").strip()
			starts_on = event.get("starts_on")

		emps = list(employees_by_event.get(name) or [])
		if not emps and legacy:
			emps = [legacy]
		if not emps:
			emps = [""]

		for emp in emps:
			if hasattr(event, "copy"):
				item = event.copy()
			else:
				item = dict(event)
			item[LEGACY_EMPLOYEE_FIELD] = emp
			item["calendar_instance_id"] = calendar_instance_id(name, starts_on, emp)
			if emp:
				emp_color = employee_colors.get(emp)
				if emp_color:
					item["color"] = emp_color
				elif not item.get("color"):
					item["color"] = DEFAULT_EVENT_COLOR
			result.append(item)
	return result


def event_assigned_sql(event_alias="e"):
	"""Clause SQL : Event assigné à %(employee)s (enfant + repli Link)."""
	return EVENT_ASSIGNED_TO_EMPLOYEE_SQL.format(event=event_alias)
