# WORKAROUND TEMPORAIRE - À SUPPRIMER quand corrigé upstream
# Issue: https://github.com/frappe/erpnext/issues/49677
#
# Problème: Les User Permissions ne sont pas appliquées en mode calendrier
# car la requête SQL de get_events() dans frappe bypass build_match_conditions()
#
# Solution: Appeler build_match_conditions() directement pour générer
# les conditions de filtre basées sur les User Permissions
#
# À supprimer quand corrigé dans frappe:
# - Ce fichier (overrides/event.py)
# - La ligne override_whitelisted_methods dans hooks.py
# - Le dossier overrides/ si vide

import datetime

import frappe
from frappe.desk.calendar import process_recurring_events
from frappe.model.db_query import DatabaseQuery
from frappe.utils import get_datetime, getdate

from vt_internal.vt_internal.utils.event_employees import (
	descendant_employee_ids,
	expand_calendar_events,
	assigned_to_any_sql,
	child_table_ready,
	dedupe_event_rows,
	extra_event_columns,
	partition_employee_filters,
)

# Colonnes déjà dans le SELECT. `field_map` ne doit pas les répéter :
# le calendrier Dokos envoie starts_on, name, custom_employé, etc.
_BASE_EVENT_FIELDS = (
	"name",
	"subject",
	"image",
	"status",
	"description",
	"color",
	"starts_on",
	"ends_on",
	"owner",
	"all_day",
	"event_type",
	"repeat_this_event",
	"rrule",
	"repeat_till",
	"custom_employé",
)


def get_match_conditions_for_event(user, ignore_permissions=False):
	"""
	Génère les conditions SQL pour les User Permissions sur Event.
	Retourne une chaîne SQL à ajouter dans la clause WHERE.
	"""
	if ignore_permissions:
		return ""

	query = DatabaseQuery("Event", user=user)
	query.tables = ["`tabEvent`"]
	match_cond = query.build_match_conditions(as_condition=True)

	if match_cond:
		return " AND " + match_cond
	return ""


def _known_event_fieldnames():
	"""Noms de champs Event, ou None si le meta n'est pas lisible."""
	try:
		meta = frappe.get_meta("Event")
	except Exception:
		return None
	names = set()
	for df in getattr(meta, "fields", None) or []:
		fieldname = getattr(df, "fieldname", None)
		if not fieldname and isinstance(df, dict):
			fieldname = df.get("fieldname")
		if fieldname:
			names.add(fieldname)
	return names or None


@frappe.whitelist()
def get_events(
	start: str | datetime.date,
	end: str | datetime.date,
	user=None,
	for_reminder=False,
	filters=None,
	field_map=None,
	limit_start=0,
	limit_page_length=None,
	additional_condition=None,
	ignore_permissions=False,
	doctype=None,
	fields=None,
	order_by=None,
) -> list[frappe._dict]:
	# `doctype`, `fields`, `order_by` : arguments du calendrier Dokos (get_args).
	# `field_map` est envoyé par ce calendrier ; on n'ajoute que les colonnes
	# qui ne sont pas déjà dans le SELECT.
	del doctype, order_by
	if not user:
		user = frappe.session.user

	# Le Link custom_employé est vidé : le filtre employé passe par la table enfant.
	employee_ids, filters = partition_employee_filters(
		filters, expand_descendants=_expand_employee_descendants
	)
	if employee_ids is not None and not employee_ids:
		return []

	filter_condition = ""
	if filters:
		from frappe.desk.reportview import get_filters_cond

		filter_condition = get_filters_cond("Event", filters, [], ignore_permissions=ignore_permissions)

	# FIX: Ajouter les conditions User Permissions (le coeur de la correction)
	match_conditions = get_match_conditions_for_event(user, ignore_permissions)

	tables = ["`tabEvent`"]
	if filter_condition and "`tabEvent Participants`" in filter_condition:
		tables.append("`tabEvent Participants`")

	extra_cols = extra_event_columns(field_map, fields, _BASE_EVENT_FIELDS, _known_event_fieldnames())
	additional_fields = ""
	if extra_cols:
		additional_fields = ", " + ", ".join(f"`tabEvent`.`{name}`" for name in extra_cols)

	employee_sql, employee_params = ("", {})
	if employee_ids:
		employee_sql, employee_params = assigned_to_any_sql(employee_ids)

	events = frappe.db.sql(
		"""
		SELECT `tabEvent`.name,
				`tabEvent`.subject,
				`tabEvent`.image,
				`tabEvent`.status,
				`tabEvent`.description,
				`tabEvent`.color,
				`tabEvent`.starts_on,
				`tabEvent`.ends_on,
				`tabEvent`.owner,
				`tabEvent`.all_day,
				`tabEvent`.event_type,
				`tabEvent`.repeat_this_event,
				`tabEvent`.rrule,
				`tabEvent`.repeat_till,
				`tabEvent`.`custom_employé`
				{additional_fields}
		FROM {tables}
		WHERE (
				(
					(date(`tabEvent`.starts_on) BETWEEN date(%(start)s) AND date(%(end)s))
					OR (date(`tabEvent`.ends_on) BETWEEN date(%(start)s) AND date(%(end)s))
					OR (
						date(`tabEvent`.starts_on) <= date(%(start)s)
						AND date(`tabEvent`.ends_on) >= date(%(end)s)
					)
				)
				OR (
					date(`tabEvent`.starts_on) <= date(%(start)s)
					AND `tabEvent`.repeat_this_event=1
					AND coalesce(`tabEvent`.repeat_till, '3000-01-01') > date(%(start)s)
				)
			)
		{reminder_condition}
		{filter_condition}
		{match_conditions}
		AND (
				`tabEvent`.event_type='Public'
				OR `tabEvent`.owner=%(user)s
				OR EXISTS(
					SELECT `tabDocShare`.name
					FROM `tabDocShare`
					WHERE `tabDocShare`.share_doctype='Event'
						AND `tabDocShare`.share_name=`tabEvent`.name
						AND `tabDocShare`.user=%(user)s
				)
			)
		{additional_condition}
		ORDER BY {order_by}
		{limit_condition}""".format(
			additional_fields=additional_fields,
			tables=", ".join(tables),
			filter_condition=filter_condition,
			match_conditions=match_conditions,  # <-- AJOUT CLÉ
			reminder_condition="AND coalesce(`tabEvent`.send_reminder, 0)=1" if for_reminder else "",
			limit_condition=f"LIMIT {limit_page_length} OFFSET {limit_start}" if limit_page_length else "",
			order_by="`tabEvent`.starts_on desc" if limit_page_length else "`tabEvent`.starts_on",
			additional_condition=(additional_condition or "") + employee_sql,
		),
		{
			"start": start,
			"end": end,
			"user": user,
			**employee_params,
		},
		as_dict=1,
	)

	# Un filtre sur une table enfant (participants) répète l'Event. On déduplique
	# avant la récurrence : les occurrences, elles, restent distinctes.
	events = dedupe_event_rows(events)

	result = []
	for event in events:
		if event.get("repeat_this_event"):
			event_start = get_datetime(start).replace(hour=0, minute=0, second=0)
			event_end = get_datetime(end).replace(hour=0, minute=0, second=0)
			if getdate(end).year < 9999:
				event_end += datetime.timedelta(days=1)

			event.doctype = "Event"
			recurring_events = list(
				process_recurring_events(event, event_start, event_end, "starts_on", "ends_on", "rrule")
			)

			if recurring_events:
				result.extend(recurring_events)
			elif event.starts_on <= event_end and (not event.ends_on or event.ends_on >= event_start):
				result.append(event)

		else:
			result.append(event)

	result = _split_events_for_calendar(result, only_employees=employee_ids)
	return sorted(result, key=lambda d: d["starts_on"])


def _expand_employee_descendants(root, inclusive):
	"""Employés du filtre « descendants of (inclusive) » (arbre Employee)."""
	found = []
	try:
		from frappe.utils.nestedset import get_descendants_of

		found = get_descendants_of("Employee", root) or []
	except Exception:
		found = []
	return descendant_employee_ids(root, found, inclusive=inclusive)


def _split_events_for_calendar(events, only_employees=None):
	"""1 Event → N blocs (un par employé), couleur de cet employé."""
	if not events:
		return events

	employees_by_event = {}
	if child_table_ready():
		names = list({e.get("name") for e in events if e.get("name")})
		if names:
			rows = frappe.db.sql(
				"""
				SELECT parent, employee
				FROM `tabEvent Employee`
				WHERE parent IN %(names)s
				  AND parenttype = 'Event'
				  AND employee IS NOT NULL
				  AND employee != ''
				ORDER BY idx ASC
				""",
				{"names": names},
				as_dict=True,
			)
			for row in rows:
				employees_by_event.setdefault(row.parent, [])
				if row.employee not in employees_by_event[row.parent]:
					employees_by_event[row.parent].append(row.employee)

	emp_ids = {emp for emps in employees_by_event.values() for emp in emps}
	for event in events:
		legacy = (event.get("custom_employé") or "").strip()
		if legacy:
			emp_ids.add(legacy)

	employee_colors = {}
	if emp_ids:
		try:
			if frappe.db.has_column("Employee", "custom_couleur"):
				for row in frappe.db.get_all(
					"Employee",
					filters={"name": ["in", list(emp_ids)]},
					fields=["name", "custom_couleur"],
				):
					if row.custom_couleur:
						employee_colors[row.name] = row.custom_couleur
		except Exception:
			employee_colors = {}

	if only_employees is not None:
		only = {(emp or "").strip() for emp in only_employees if (emp or "").strip()}
		kept = []
		for event in events:
			name = event.get("name")
			emps = [emp for emp in (employees_by_event.get(name) or []) if emp in only]
			legacy = (event.get("custom_employé") or "").strip()
			if not emps and legacy in only and not employees_by_event.get(name):
				emps = [legacy]
			if not emps:
				continue
			employees_by_event[name] = emps
			kept.append(event)
		events = kept

	return expand_calendar_events(events, employees_by_event, employee_colors)
