# Copyright (c) 2026, Verre & Transparence and contributors
# Tests unitaires de l'assignation multi-employés (sans site Frappe).

import importlib.util
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock

if "frappe" not in sys.modules:
	sys.modules["frappe"] = MagicMock()

_MODULE_PATH = Path(__file__).with_name("event_employees.py")
_SPEC = importlib.util.spec_from_file_location("vt_event_employees", _MODULE_PATH)
_MOD = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_MOD)

absorb_legacy_employee = _MOD.absorb_legacy_employee
calendar_instance_id = _MOD.calendar_instance_id
event_doc_name = _MOD.event_doc_name
employee_ids_from_rows = _MOD.employee_ids_from_rows
annotate_calendar_events = _MOD.annotate_calendar_events
assigned_to_any_sql = _MOD.assigned_to_any_sql
dedupe_event_rows = _MOD.dedupe_event_rows
expand_calendar_events = _MOD.expand_calendar_events
extra_event_columns = _MOD.extra_event_columns
descendant_employee_ids = _MOD.descendant_employee_ids
partition_employee_filters = _MOD.partition_employee_filters
get_event_employee_ids = _MOD.get_event_employee_ids
resolve_canonical_color = _MOD.resolve_canonical_color
DEFAULT_EVENT_COLOR = _MOD.DEFAULT_EVENT_COLOR
EVENT_EMPLOYEE_FIELD = _MOD.EVENT_EMPLOYEE_FIELD
LEGACY_EMPLOYEE_FIELD = _MOD.LEGACY_EMPLOYEE_FIELD


class _FakeDoc(dict):
	def append(self, field, row):
		self.setdefault(field, []).append(row)

	def set(self, field, value):
		self[field] = value


class TestEmployeeIds(unittest.TestCase):
	def test_child_table_wins_over_legacy(self):
		doc = {
			"custom_event_employees": [
				{"employee": "EMP-A"},
				{"employee": "EMP-B"},
				{"employee": "EMP-A"},
				{"employee": ""},
			],
			"custom_employé": "EMP-LEGACY",
		}
		self.assertEqual(get_event_employee_ids(doc), ["EMP-A", "EMP-B"])

	def test_legacy_fallback_when_table_empty(self):
		doc = {"custom_event_employees": [], "custom_employé": "EMP-1"}
		self.assertEqual(get_event_employee_ids(doc), ["EMP-1"])

	def test_no_employees(self):
		self.assertEqual(get_event_employee_ids({}), [])
		self.assertEqual(employee_ids_from_rows(None, legacy=""), [])


class TestAbsorbLegacyEmployee(unittest.TestCase):
	def test_leftover_link_not_reinjected_when_table_differs(self):
		doc = _FakeDoc(
			{
				EVENT_EMPLOYEE_FIELD: [{"employee": "EMP-SOLENE"}],
				LEGACY_EMPLOYEE_FIELD: "EMP-AHMED",
			}
		)
		absorb_legacy_employee(doc)
		ids = [r["employee"] for r in doc[EVENT_EMPLOYEE_FIELD]]
		self.assertEqual(ids, ["EMP-SOLENE"])
		self.assertIsNone(doc[LEGACY_EMPLOYEE_FIELD])

	def test_empty_table_absorbs_link_once_then_clears(self):
		doc = _FakeDoc({EVENT_EMPLOYEE_FIELD: [], LEGACY_EMPLOYEE_FIELD: "EMP-AHMED"})
		absorb_legacy_employee(doc)
		ids = [r["employee"] for r in doc[EVENT_EMPLOYEE_FIELD]]
		self.assertEqual(ids, ["EMP-AHMED"])
		self.assertIsNone(doc[LEGACY_EMPLOYEE_FIELD])
		# Second save : Link déjà vide, table remplie → pas de doublon.
		absorb_legacy_employee(doc)
		ids = [r["employee"] for r in doc[EVENT_EMPLOYEE_FIELD]]
		self.assertEqual(ids, ["EMP-AHMED"])
		self.assertIsNone(doc[LEGACY_EMPLOYEE_FIELD])

	def test_empty_table_and_empty_link_stays_unassigned(self):
		doc = _FakeDoc({EVENT_EMPLOYEE_FIELD: [], LEGACY_EMPLOYEE_FIELD: "EMP-AHMED"})
		absorb_legacy_employee(doc)
		doc[EVENT_EMPLOYEE_FIELD] = []
		absorb_legacy_employee(doc)
		self.assertEqual(doc[EVENT_EMPLOYEE_FIELD], [])
		self.assertIsNone(doc[LEGACY_EMPLOYEE_FIELD])


class TestCanonicalColor(unittest.TestCase):
	def test_vehicle_wins(self):
		self.assertEqual(resolve_canonical_color("#111111", ["#aaaaaa", "#bbbbbb"]), "#111111")

	def test_first_employee_when_no_vehicle(self):
		self.assertEqual(resolve_canonical_color(None, ["#aaaaaa", "#bbbbbb"]), "#aaaaaa")

	def test_yellow_default(self):
		self.assertEqual(resolve_canonical_color(None, []), DEFAULT_EVENT_COLOR)
		self.assertEqual(resolve_canonical_color("", [None, ""]), DEFAULT_EVENT_COLOR)


class TestExpandCalendarEvents(unittest.TestCase):
	def test_splits_one_event_into_n_blocks(self):
		events = [
			{
				"name": "EV-1",
				"subject": "Chantier",
				"starts_on": "2026-09-06 08:00:00",
				"color": "#000000",
				"custom_employé": "EMP-OLD",
			}
		]
		expanded = expand_calendar_events(
			events,
			{"EV-1": ["EMP-A", "EMP-B"]},
			{"EMP-A": "#aa0000", "EMP-B": "#00aa00"},
		)
		self.assertEqual(len(expanded), 2)
		self.assertEqual(expanded[0]["name"], "EV-1")
		self.assertEqual(expanded[1]["name"], "EV-1")
		self.assertEqual(expanded[0]["custom_employé"], "EMP-A")
		self.assertEqual(expanded[1]["custom_employé"], "EMP-B")
		self.assertEqual(expanded[0]["color"], "#aa0000")
		self.assertEqual(expanded[1]["color"], "#00aa00")
		self.assertNotEqual(expanded[0]["calendar_instance_id"], expanded[1]["calendar_instance_id"])
		self.assertTrue(expanded[0]["calendar_instance_id"].startswith("EV-1::"))

	def test_unassigned_stays_single_block(self):
		events = [{"name": "EV-2", "starts_on": "2026-09-06 09:00:00", "color": "#FFEE00"}]
		expanded = expand_calendar_events(events, {}, {})
		self.assertEqual(len(expanded), 1)
		self.assertEqual(expanded[0]["custom_employé"], "")
		self.assertEqual(
			expanded[0]["calendar_instance_id"], calendar_instance_id("EV-2", "2026-09-06 09:00:00", "")
		)

	def test_legacy_link_when_child_missing(self):
		events = [
			{
				"name": "EV-3",
				"starts_on": "2026-09-06 10:00:00",
				"custom_employé": "EMP-LEGACY",
				"color": "#123456",
			}
		]
		expanded = expand_calendar_events(events, {}, {"EMP-LEGACY": "#abcdef"})
		self.assertEqual(len(expanded), 1)
		self.assertEqual(expanded[0]["custom_employé"], "EMP-LEGACY")
		self.assertEqual(expanded[0]["color"], "#abcdef")

	def test_annotate_keeps_one_row_for_several_employees(self):
		events = [
			{
				"name": "EV03634",
				"starts_on": "2026-11-27 09:00:00",
				"color": "#VEHICLE",
				"custom_employé": "",
			}
		]
		annotated = annotate_calendar_events(
			events,
			{"EV03634": ["EMP-A", "EMP-B"]},
			{"EMP-A": "#aa0000", "EMP-B": "#00aa00"},
		)
		self.assertEqual(len(annotated), 1)
		self.assertEqual(annotated[0]["name"], "EV03634")
		self.assertEqual(annotated[0]["vt_employees"], ["EMP-A", "EMP-B"])
		self.assertNotIn("calendar_instance_id", annotated[0])
		# Plusieurs employés : on garde la couleur du document (pas N aplats).
		self.assertEqual(annotated[0]["color"], "#VEHICLE")

	def test_annotate_filtered_to_one_employee_uses_that_color(self):
		events = [{"name": "EV03634", "color": "#VEHICLE", "custom_employé": ""}]
		annotated = annotate_calendar_events(
			events,
			{"EV03634": ["EMP-A", "EMP-B"]},
			{"EMP-A": "#aa0000", "EMP-B": "#00aa00"},
			only_employees=["EMP-B"],
		)
		self.assertEqual(len(annotated), 1)
		self.assertEqual(annotated[0]["vt_employees"], ["EMP-B"])
		self.assertEqual(annotated[0]["custom_employé"], "EMP-B")
		self.assertEqual(annotated[0]["color"], "#00aa00")

	def test_annotate_drops_event_outside_the_employee_filter(self):
		events = [
			{"name": "EV-1", "custom_employé": "EMP-A"},
			{"name": "EV-2", "custom_employé": ""},
		]
		annotated = annotate_calendar_events(events, {}, {}, only_employees=["EMP-B"])
		self.assertEqual(annotated, [])

	def test_dedupe_event_rows_keeps_the_first_name(self):
		rows = dedupe_event_rows(
			[
				{"name": "EV03634", "custom_employé": "EMP-A"},
				{"name": "EV03634", "custom_employé": "EMP-B"},
				{"name": "EV-2", "custom_employé": ""},
			]
		)
		self.assertEqual([row["name"] for row in rows], ["EV03634", "EV-2"])
		self.assertEqual(rows[0]["custom_employé"], "EMP-A")

	def test_partition_employee_filter_leaves_other_filters(self):
		ids, rest = partition_employee_filters(
			[
				["Event", "custom_employé", "=", "EMP-1"],
				["Event", "status", "=", "Open"],
			]
		)
		self.assertEqual(ids, ["EMP-1"])
		self.assertEqual(rest, [["Event", "status", "=", "Open"]])

	def test_partition_employee_filter_in_and_json_string(self):
		ids, rest = partition_employee_filters(
			'[["Event","custom_employé","in",["EMP-1","EMP-2"]],["Event","company","=","v-and-t"]]'
		)
		self.assertEqual(ids, ["EMP-1", "EMP-2"])
		self.assertEqual(rest, [["Event", "company", "=", "v-and-t"]])

	def test_descendants_inclusive_expands_the_tree(self):
		def expand(root, inclusive):
			self.assertEqual(root, "EMP-PARENT")
			self.assertTrue(inclusive)
			return ["EMP-PARENT", "EMP-CHILD"]

		ids, rest = partition_employee_filters(
			[["Event", "custom_employé", "descendants of (inclusive)", "EMP-PARENT"]],
			expand_descendants=expand,
		)
		self.assertEqual(ids, ["EMP-PARENT", "EMP-CHILD"])
		self.assertIsNone(rest)
		self.assertEqual(
			descendant_employee_ids("EMP-PARENT", ["EMP-CHILD", "EMP-PARENT"]),
			["EMP-PARENT", "EMP-CHILD"],
		)

	def test_descendants_without_tree_keeps_the_root(self):
		ids, _rest = partition_employee_filters(
			[["Event", "custom_employé", "descendants of (inclusive)", "EMP-PARENT"]]
		)
		self.assertEqual(ids, ["EMP-PARENT"])

	def test_partition_without_employee_filter(self):
		ids, rest = partition_employee_filters([["Event", "status", "=", "Open"]])
		self.assertIsNone(ids)
		self.assertEqual(rest, [["Event", "status", "=", "Open"]])

	def test_extra_event_columns_skips_duplicates_and_unsafe_names(self):
		base = ("name", "starts_on", "custom_employé")
		known = set(base) | {"custom_visite_technique", "subject"}
		extra = extra_event_columns(
			{
				"id": "name",
				"start": "starts_on",
				"custom_employé": "custom_employé",
				"vt": "custom_visite_technique",
				"bad": "starts_on; DROP TABLE",
			},
			["subject", "name", "not_a_field"],
			base,
			known,
		)
		self.assertEqual(extra, ["custom_visite_technique", "subject"])
		self.assertEqual(extra_event_columns({"id": "name"}, None, base, None), [])

	def test_assigned_sql_binds_employee_ids(self):
		sql, params = assigned_to_any_sql(["EMP-1", "O'Hara"])
		self.assertNotIn("O'Hara", sql)
		self.assertNotIn("EMP-1", sql)
		self.assertEqual(params["vt_cal_emp_0"], "EMP-1")
		self.assertEqual(params["vt_cal_emp_1"], "O'Hara")
		self.assertIn("%(vt_cal_emp_0)s", sql)
		self.assertIn("%(vt_cal_emp_1)s", sql)
		self.assertTrue(sql.strip().startswith("AND"))

	def test_employee_color_overrides_vehicle_canonical_on_blocks(self):
		events = [{"name": "EV-4", "starts_on": "x", "color": "#VEHICLE", "custom_employé": ""}]
		expanded = expand_calendar_events(events, {"EV-4": ["EMP-A"]}, {"EMP-A": "#EMP"})
		self.assertEqual(expanded[0]["color"], "#EMP")


class TestEventDocName(unittest.TestCase):
	def test_strips_instance_id_and_encoded_url(self):
		self.assertEqual(
			event_doc_name("EV02793::2026-10-12 09:15:00::Elmedhi Chaoui"),
			"EV02793",
		)
		self.assertEqual(
			event_doc_name("EV02793%3A%3A2026-10-12%2009%3A15%3A00%3A%3AElmedhi%20Chaoui"),
			"EV02793",
		)
		self.assertEqual(
			event_doc_name(
				"https://bureau.verretransparence.fr/desk/event/"
				"EV02793%3A%3A2026-10-12%2009%3A15%3A00%3A%3AElmedhi%20Chaoui"
			),
			"EV02793",
		)
		self.assertEqual(event_doc_name("/app/event/EV02793"), "EV02793")
		self.assertEqual(event_doc_name("EV02793"), "EV02793")
		self.assertEqual(event_doc_name(""), "")
		self.assertEqual(event_doc_name(None), "")


class TestPrevisionnelProjectDedupe(unittest.TestCase):
	def test_hours_counted_once_per_event(self):
		from collections import defaultdict

		events = [
			{
				"event_name": "EV-1",
				"project": "P1",
				"employee": "A",
				"starts_on": "2026-09-06 08:00:00",
				"ends_on": "2026-09-06 10:00:00",
			},
			{
				"event_name": "EV-1",
				"project": "P1",
				"employee": "B",
				"starts_on": "2026-09-06 08:00:00",
				"ends_on": "2026-09-06 10:00:00",
			},
		]
		seen = set()
		hours = defaultdict(float)

		def fake_hours(start, end):
			return 2.0 if start and end else 0

		for event in events:
			name = event["event_name"]
			if name in seen:
				continue
			seen.add(name)
			hours[event["project"]] += fake_hours(event["starts_on"], event["ends_on"])
		self.assertEqual(hours["P1"], 2.0)


if __name__ == "__main__":
	unittest.main()
