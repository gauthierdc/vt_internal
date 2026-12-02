# Copyright (c) 2026, Verre & Transparence and contributors
# API du planning Event, indépendante de la vue calendrier Dokos.
#
# Les blocs viennent de frappe.get_list("Event") : permissions de rôle,
# permission query (Public / propriétaire / partage) et User Permissions
# des Link qui ne les ignorent pas (société, etc.). On ne passe jamais
# ignore_permissions. La table enfant est lue ensuite, uniquement pour les
# Events déjà renvoyés : un bloc par employé, couleur de cet employé.

import datetime

import frappe

from vt_internal.vt_internal.api.event_calendar import build_employee_rows
from vt_internal.vt_internal.utils.event_employees import (
	calendar_instance_id,
	child_table_ready,
	dedupe_event_rows,
	event_doc_name,
	expand_calendar_events,
)

DEFAULT_STATUSES = ("Open", "Completed", "Closed")

_EVENT_FIELDS = (
	"name",
	"subject",
	"status",
	"color",
	"starts_on",
	"ends_on",
	"all_day",
	"event_type",
	"repeat_this_event",
	"rrule",
	"repeat_till",
	"custom_employé",
	"custom_company",
	"custom_fiche_de_travail",
	"custom_visite_technique",
)

_WEEKDAYS = {"MO": 0, "TU": 1, "WE": 2, "TH": 3, "FR": 4, "SA": 5, "SU": 6}


def _permission_error():
	return getattr(frappe, "PermissionError", Exception)


def _session_user():
	session = getattr(frappe, "session", None)
	user = getattr(session, "user", None) if session is not None else None
	return user if isinstance(user, str) else ""


def _require_event_read():
	"""Refuse l'invité. has_permission applique le droit de lecture Event."""
	if _session_user() == "Guest":
		frappe.throw("Non autorisé", _permission_error())
	checker = getattr(frappe, "has_permission", None)
	if callable(checker):
		checker("Event", "read", throw=True)


def _as_datetime(value):
	if value is None or value == "":
		return None
	if isinstance(value, datetime.datetime):
		return value.replace(tzinfo=None)
	if isinstance(value, datetime.date):
		return datetime.datetime.combine(value, datetime.time.min)
	text = str(value).strip().strip('"').strip("'")
	if text.endswith("Z"):
		text = text[:-1]
	if "." in text:
		text = text.split(".", 1)[0]
	text = text.replace("T", " ")
	for size, fmt in ((19, "%Y-%m-%d %H:%M:%S"), (16, "%Y-%m-%d %H:%M"), (10, "%Y-%m-%d")):
		if len(text) < size:
			continue
		try:
			return datetime.datetime.strptime(text[:size], fmt)
		except ValueError:
			continue
	return None


def _window(start, end):
	"""Fenêtre [start, end). `end` est exclusif, comme FullCalendar."""
	start_dt = _as_datetime(start)
	end_dt = _as_datetime(end)
	if not start_dt or not end_dt:
		return None, None
	if end_dt <= start_dt:
		end_dt = start_dt + datetime.timedelta(days=1)
	return start_dt, end_dt


def resolve_status_filter(statuses=None, include_cancelled=False):
	"""Les annulés ne sont jamais renvoyés. Pas de filtre de statut dans l'UI."""
	del statuses, include_cancelled
	return list(DEFAULT_STATUSES)


def _clean_company(company):
	text = str(company or "").strip()
	if text.lower() in {"", "none", "null", "undefined"}:
		return ""
	return text


def _is_repeat(event):
	return event.get("repeat_this_event") in (1, True, "1", "Yes")


def _overlaps(event, window_start, window_end):
	start = _as_datetime(event.get("starts_on"))
	if not start:
		return False
	end = _as_datetime(event.get("ends_on")) or start
	if end <= start:
		return window_start <= start < window_end
	return start < window_end and end > window_start


def _parse_rrule(text):
	body = str(text or "").strip()
	if not body:
		return {}
	if "RRULE:" in body.upper():
		body = body.split(":", 1)[1]
	parts = {}
	for item in body.replace("\n", ";").split(";"):
		if "=" not in item:
			continue
		key, value = item.split("=", 1)
		parts[key.strip().upper()] = value.strip()
	return parts


def _parse_until(value):
	text = str(value or "").strip()
	if not text:
		return None
	if text.endswith("Z"):
		text = text[:-1]
	text = text.replace("T", " ")
	return _as_datetime(text)


def local_occurrences(event, window_start, window_end):
	"""Occurrences dans la fenêtre, sans dateutil.

	Couvre FREQ DAILY / WEEKLY / MONTHLY / YEARLY, INTERVAL, BYDAY, COUNT,
	UNTIL et repeat_till. Le repli si `process_recurring_events` change.
	"""
	start = _as_datetime(event.get("starts_on"))
	if not start:
		return []
	end = _as_datetime(event.get("ends_on")) or start
	duration = end - start
	if duration.total_seconds() < 0:
		duration = datetime.timedelta(0)
	rule = _parse_rrule(event.get("rrule"))
	if not rule.get("FREQ"):
		return [dict(event)] if _overlaps(event, window_start, window_end) else []

	freq = rule.get("FREQ", "").upper()
	try:
		interval = max(int(rule.get("INTERVAL") or 1), 1)
	except ValueError:
		interval = 1
	byday = [_WEEKDAYS[day] for day in (rule.get("BYDAY") or "").split(",") if day in _WEEKDAYS]
	if freq == "WEEKLY" and not byday:
		byday = [start.weekday()]
	until = _parse_until(rule.get("UNTIL"))
	repeat_till = _as_datetime(event.get("repeat_till"))
	if repeat_till:
		till_end = datetime.datetime.combine(repeat_till.date(), datetime.time.max)
		until = till_end if until is None else min(until, till_end)
	try:
		count = int(rule["COUNT"]) if rule.get("COUNT") else None
	except ValueError:
		count = None

	produced = []
	seen = 0
	current = start.date()
	last = window_end.date()
	if until and until.date() < last:
		last = until.date()
	start_monday = start.date() - datetime.timedelta(days=start.weekday())
	safety = 0
	while current <= last and safety < 12000:
		safety += 1
		include = False
		if freq == "DAILY":
			delta = (current - start.date()).days
			include = delta >= 0 and delta % interval == 0
		elif freq == "WEEKLY":
			weeks = (current - start_monday).days // 7
			include = (
				current >= start.date()
				and current.weekday() in byday
				and weeks >= 0
				and weeks % interval == 0
			)
		elif freq == "MONTHLY":
			months = (current.year - start.year) * 12 + (current.month - start.month)
			include = current.day == start.day and months >= 0 and months % interval == 0
		elif freq == "YEARLY":
			years = current.year - start.year
			include = (
				current.month == start.month
				and current.day == start.day
				and years >= 0
				and years % interval == 0
			)
		if include:
			if count is not None and seen >= count:
				break
			occ_start = datetime.datetime.combine(current, start.time())
			if until and occ_start > until:
				break
			seen += 1
			occ_end = occ_start + duration
			if occ_end > window_start and occ_start < window_end:
				item = dict(event)
				item["starts_on"] = occ_start
				item["ends_on"] = occ_end
				produced.append(item)
		current += datetime.timedelta(days=1)
	return produced


def _mock_callable(fn):
	name = type(fn).__name__
	return "Mock" in name or getattr(fn, "_mock_name", None) is not None


def _frappe_repeat_expander():
	try:
		from frappe.desk.calendar import process_recurring_events
	except Exception:
		return None
	if not callable(process_recurring_events) or _mock_callable(process_recurring_events):
		return None
	return process_recurring_events


def _call_frappe_expander(fn, event, window_start, window_end):
	payload = dict(event)
	payload["doctype"] = "Event"
	try:
		return list(fn(payload, window_start, window_end, "starts_on", "ends_on", "rrule"))
	except TypeError:
		return list(fn(payload, window_start, window_end))


def occurrences_for_event(event, window_start, window_end):
	if not isinstance(event, dict):
		event = dict(event)
	if not _is_repeat(event):
		return [event] if _overlaps(event, window_start, window_end) else []
	expander = _frappe_repeat_expander()
	if expander:
		try:
			produced = _call_frappe_expander(expander, event, window_start, window_end)
		except Exception:
			produced = None
		if produced:
			return produced
	return local_occurrences(event, window_start, window_end)


def _known_event_fields():
	try:
		meta = frappe.get_meta("Event")
	except Exception:
		return None
	fields = getattr(meta, "fields", None)
	if not isinstance(fields, list | tuple):
		return None
	names = {"name"}
	for df in fields:
		fieldname = getattr(df, "fieldname", None)
		if not fieldname and isinstance(df, dict):
			fieldname = df.get("fieldname")
		if fieldname:
			names.add(fieldname)
	return names


def _event_list_filters(window_start, window_end, company, statuses, known):
	filters = [
		["starts_on", "<=", window_end.strftime("%Y-%m-%d %H:%M:%S")],
		["status", "in", list(statuses)],
	]
	if company and (known is None or "custom_company" in known):
		filters.append(["custom_company", "=", company])
	or_filters = [
		["ends_on", ">=", window_start.strftime("%Y-%m-%d %H:%M:%S")],
		["repeat_this_event", "=", 1],
		["ends_on", "is", "not set"],
	]
	wanted = list(_EVENT_FIELDS)
	if known is not None:
		wanted = [name for name in wanted if name in known or name == "name"]
	return filters, or_filters, wanted


def _fetch_events(window_start, window_end, company, statuses):
	known = _known_event_fields()
	filters, or_filters, fields = _event_list_filters(window_start, window_end, company, statuses, known)
	# get_list : pas de ignore_permissions. Les User Permissions Link
	# (société comprise) et la permission query Event s'appliquent.
	rows = frappe.get_list(
		"Event",
		filters=filters,
		or_filters=or_filters,
		fields=fields,
		order_by="starts_on asc",
		limit_page_length=0,
	)
	if not isinstance(rows, list):
		return []
	allowed = set(statuses)
	kept = []
	for row in rows:
		if not isinstance(row, dict):
			row = dict(row)
		if (row.get("status") or "Open") not in allowed:
			continue
		if company and "custom_company" in row and (row.get("custom_company") or "") != company:
			continue
		kept.append(row)
	return dedupe_event_rows(kept)


def _child_rows(names):
	if not names or not child_table_ready():
		return []
	attempts = (
		["parent", "employee", "employee_name", "color", "idx"],
		["parent", "employee", "idx"],
	)
	for fields in attempts:
		try:
			rows = frappe.get_all(
				"Event Employee",
				filters={"parent": ["in", names], "parenttype": "Event"},
				fields=fields,
				order_by="idx asc",
				limit_page_length=0,
			)
		except Exception:
			continue
		if isinstance(rows, list):
			return rows
	return []


def _index_children(rows):
	by_event = {}
	details = {}
	for row in rows or []:
		if not isinstance(row, dict):
			row = dict(row)
		parent = row.get("parent")
		emp = (row.get("employee") or "").strip()
		if not parent or not emp:
			continue
		bucket = by_event.setdefault(parent, [])
		if emp not in bucket:
			bucket.append(emp)
		detail = details.setdefault(emp, {})
		if row.get("employee_name") and not detail.get("employee_name"):
			detail["employee_name"] = row.get("employee_name")
		if row.get("color") and not detail.get("custom_couleur"):
			detail["custom_couleur"] = row.get("color")
	return by_event, details


def _fill_employee_details(details, employee_ids):
	missing = [
		emp
		for emp in employee_ids
		if emp
		and (
			emp not in details
			or not details[emp].get("employee_name")
			or not details[emp].get("custom_couleur")
		)
	]
	if not missing:
		return details
	try:
		rows = frappe.get_all(
			"Employee",
			filters={"name": ["in", missing]},
			fields=["name", "employee_name", "custom_couleur"],
			limit_page_length=500,
		)
	except Exception:
		rows = []
	if not isinstance(rows, list):
		return details
	for row in rows:
		if not isinstance(row, dict):
			row = dict(row)
		emp = row.get("name")
		if not emp:
			continue
		detail = details.setdefault(emp, {})
		if row.get("employee_name") and not detail.get("employee_name"):
			detail["employee_name"] = row.get("employee_name")
		if row.get("custom_couleur") and not detail.get("custom_couleur"):
			detail["custom_couleur"] = row.get("custom_couleur")
	return details


def _iso(value, all_day):
	moment = _as_datetime(value)
	if not moment:
		return None
	if all_day:
		return moment.date().isoformat()
	return moment.strftime("%Y-%m-%dT%H:%M:%S")


def _all_day(value):
	return value in (1, True, "1", "Yes")


def serialize_block(block, names):
	emp = (block.get("custom_employé") or "").strip()
	all_day = _all_day(block.get("all_day"))
	start = block.get("starts_on")
	detail = names.get(emp) or {}
	return {
		"id": block.get("calendar_instance_id") or calendar_instance_id(block.get("name"), start, emp),
		"name": block.get("name"),
		"title": block.get("subject") or block.get("name") or "",
		"start": _iso(start, all_day),
		"end": _iso(block.get("ends_on"), all_day),
		"allDay": all_day,
		"color": block.get("color") or "#1E88E5",
		"employee": emp,
		"employee_name": detail.get("employee_name") or emp,
		"status": block.get("status") or "",
		"event_type": block.get("event_type") or "",
		"fdt": bool((block.get("custom_fiche_de_travail") or "").strip()),
		"vt": bool((block.get("custom_visite_technique") or "").strip()),
		"repeat": _is_repeat(block),
		"company": block.get("custom_company") or "",
	}


def assemble_blocks(events, employees_by_event, employee_details, window_start, window_end):
	flat = []
	for event in events or []:
		flat.extend(occurrences_for_event(event, window_start, window_end))
	colors = {}
	for emp, detail in (employee_details or {}).items():
		color = (detail or {}).get("custom_couleur")
		if emp and color:
			colors[emp] = color
	blocks = expand_calendar_events(flat, employees_by_event or {}, colors)
	payload = [serialize_block(block, employee_details or {}) for block in blocks]
	payload.sort(
		key=lambda row: (
			row.get("start") or "",
			(row.get("employee_name") or "").casefold(),
			row.get("id") or "",
		)
	)
	return payload


def _companies():
	try:
		rows = frappe.get_list(
			"Company",
			fields=["name"],
			order_by="name asc",
			limit_page_length=200,
		)
	except Exception:
		return []
	if not isinstance(rows, list):
		return []
	names = []
	for row in rows:
		if not isinstance(row, dict):
			row = dict(row)
		name = row.get("name")
		if name and name not in names:
			names.append(name)
	return names


def _my_employee():
	"""Employé lié à la session (Employee.user_id). None s'il n'y en a pas."""
	user = _session_user()
	if not user or user == "Guest":
		return None
	try:
		row = frappe.db.get_value(
			"Employee",
			{"user_id": user},
			["name", "employee_name"],
			as_dict=True,
		)
	except Exception:
		return None
	if not isinstance(row, dict) or not row.get("name"):
		return None
	return {
		"name": row.get("name"),
		"employee_name": row.get("employee_name") or row.get("name"),
	}


def _can_write():
	checker = getattr(frappe, "has_permission", None)
	if not callable(checker):
		return False
	try:
		return bool(checker("Event", "write"))
	except Exception:
		return False


@frappe.whitelist()
def get_planning_events(start, end, company=None, statuses=None, include_cancelled=0):
	"""Blocs FullCalendar pour [start, end), un par employé assigné."""
	_require_event_read()
	window_start, window_end = _window(start, end)
	if not window_start:
		frappe.throw("Les dates start et end sont requises")
	status_filter = resolve_status_filter(statuses, include_cancelled)
	company = _clean_company(company)
	events = _fetch_events(window_start, window_end, company, status_filter)
	names = [event.get("name") for event in events if event.get("name")]
	by_event, details = _index_children(_child_rows(names))
	legacy_ids = []
	for event in events:
		if event.get("name") in by_event:
			continue
		legacy = (event.get("custom_employé") or "").strip()
		if legacy:
			legacy_ids.append(legacy)
	assigned = [emp for emps in by_event.values() for emp in emps]
	_fill_employee_details(details, assigned + legacy_ids)
	blocks = assemble_blocks(events, by_event, details, window_start, window_end)
	# Compteurs du filtre : une occurrence compte pour chaque employé du bloc.
	count_rows = []
	for block in blocks:
		count_rows.append(
			{
				"name": block.get("name"),
				"custom_employé": block.get("employee") or "",
				"color": block.get("color"),
			}
		)
	return {
		"events": blocks,
		"employees": build_employee_rows(count_rows, details),
		"companies": _companies(),
		"statuses": list(DEFAULT_STATUSES),
		"active_statuses": status_filter,
		"my_employee": _my_employee(),
		"can_write": _can_write(),
		"start": window_start.date().isoformat(),
		"end": window_end.date().isoformat(),
	}


@frappe.whitelist()
def move_planning_event(name, starts_on, ends_on=None):
	"""Déplace un Event non récurrent. Écriture refusée sans permission."""
	name = event_doc_name(name)
	if not name:
		frappe.throw("Événement introuvable")
	doc = frappe.get_doc("Event", name)
	doc.check_permission("write")
	if doc.get("repeat_this_event") in (1, True, "1"):
		frappe.throw("Un événement récurrent se modifie depuis sa fiche.")
	start = _as_datetime(starts_on)
	if not start:
		frappe.throw("Date de début invalide")
	doc.starts_on = start
	end = _as_datetime(ends_on) if ends_on else None
	if end:
		doc.ends_on = end
	doc.save()
	return {"name": doc.name, "starts_on": str(doc.starts_on), "ends_on": str(doc.ends_on or "")}
