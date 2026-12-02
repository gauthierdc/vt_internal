# Copyright (c) 2026, Verre & Transparence and contributors
# Tests de l'API planning (sans site Frappe).

import importlib.util
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

_APP_ROOT = Path(__file__).resolve().parents[3]
if str(_APP_ROOT) not in sys.path:
	sys.path.insert(0, str(_APP_ROOT))

if "frappe" not in sys.modules:
	sys.modules["frappe"] = MagicMock()

frappe = sys.modules["frappe"]


class PermissionError(Exception):
	pass


def _throw(msg, exc=None, **kwargs):
	klass = exc if isinstance(exc, type) and issubclass(exc, BaseException) else Exception
	raise klass(msg)


def _whitelist(*args, **kwargs):
	if args and callable(args[0]):
		return args[0]

	def decorator(fn):
		return fn

	return decorator


frappe.whitelist = _whitelist
frappe.PermissionError = PermissionError
frappe.throw.side_effect = _throw
frappe.session = SimpleNamespace(user="alice@verre.test")
frappe.has_permission.side_effect = lambda *args, **kwargs: True
frappe.db.table_exists.return_value = True

_MODULE_PATH = Path(__file__).with_name("planning_calendar.py")
_SPEC = importlib.util.spec_from_file_location("vt_planning_calendar_api", _MODULE_PATH)
MOD = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(MOD)


FIVE = [
	("EMP-1", "Alice Martin", "#e53935"),
	("EMP-2", "Bruno Bernard", "#1e88e5"),
	("EMP-3", "Chloé Cohen", "#43a047"),
	("EMP-4", "David Dupont", "#fb8c00"),
	("EMP-5", "Emma Esser", "#8e24aa"),
]


def _event(**kwargs):
	base = {
		"name": "EV03627",
		"subject": "Pose vitrage",
		"status": "Open",
		"color": "#FFEE00",
		"starts_on": "2026-12-02 09:00:00",
		"ends_on": "2026-12-02 11:00:00",
		"all_day": 0,
		"event_type": "Public",
		"repeat_this_event": 0,
		"rrule": None,
		"repeat_till": None,
		"custom_employé": "",
		"custom_company": "Verre & Transparence",
	}
	base.update(kwargs)
	return base


class TestPlanningCalendarApi(unittest.TestCase):
	def setUp(self):
		frappe.session.user = "alice@verre.test"
		frappe.has_permission.side_effect = lambda *args, **kwargs: True
		self.event_calls = []

	def _install(self, events, children=None, employees=None, companies=None):
		def get_list(doctype, *args, **kwargs):
			if doctype == "Event":
				self.event_calls.append(kwargs)
				return list(events)
			if doctype == "Company":
				return list(companies or [{"name": "Verre & Transparence"}, {"name": "Riviera"}])
			return []

		def get_all(doctype, *args, **kwargs):
			if doctype == "Event":
				raise AssertionError("Event doit passer par get_list")
			if doctype == "Event Employee":
				return list(children or [])
			if doctype == "Employee":
				return list(employees or [])
			return []

		frappe.get_list.side_effect = get_list
		frappe.get_all.side_effect = get_all
		frappe.db.table_exists.return_value = True

	def _load(self, **kwargs):
		args = {"start": "2026-12-01", "end": "2026-12-08"}
		args.update(kwargs)
		return MOD.get_planning_events(**args)

	def test_five_employees_become_five_blocks_with_their_colors(self):
		children = [
			{"parent": "EV03627", "employee": emp, "employee_name": name, "color": color, "idx": index}
			for index, (emp, name, color) in enumerate(FIVE, start=1)
		]
		self._install([_event()], children)
		payload = self._load(company="Verre & Transparence")
		blocks = payload["events"]
		self.assertEqual(len(blocks), 5)
		self.assertEqual({block["name"] for block in blocks}, {"EV03627"})
		self.assertEqual(len({block["id"] for block in blocks}), 5)
		by_emp = {block["employee"]: block for block in blocks}
		self.assertEqual(set(by_emp), {emp for emp, _name, _color in FIVE})
		for emp, name, color in FIVE:
			self.assertEqual(by_emp[emp]["color"], color)
			self.assertEqual(by_emp[emp]["employee_name"], name)
			self.assertIn(emp, by_emp[emp]["id"])
		counts = {row["name"]: row["event_count"] for row in payload["employees"]}
		self.assertEqual(set(counts), {emp for emp, _name, _color in FIVE})
		self.assertTrue(all(count == 1 for count in counts.values()))
		self.assertEqual(self.event_calls[0]["filters"][2], ["custom_company", "=", "Verre & Transparence"])
		self.assertNotIn("ignore_permissions", self.event_calls[0])

	def test_legacy_employee_when_child_table_is_empty(self):
		self._install(
			[_event(name="EV-LEG", custom_employé="EMP-9", **{"custom_company": "Verre & Transparence"})],
			children=[],
			employees=[{"name": "EMP-9", "employee_name": "Nora Nedelec", "custom_couleur": "#112233"}],
		)
		payload = self._load()
		self.assertEqual(len(payload["events"]), 1)
		block = payload["events"][0]
		self.assertEqual(block["employee"], "EMP-9")
		self.assertEqual(block["employee_name"], "Nora Nedelec")
		self.assertEqual(block["color"], "#112233")

	def test_fdt_and_vt_flags_travel_with_each_block(self):
		self._install(
			[
				_event(name="EV-FDT", custom_fiche_de_travail="FDT-042", custom_visite_technique=""),
				_event(name="EV-VT", custom_fiche_de_travail=None, custom_visite_technique="VT-9"),
				_event(name="EV-BARE", custom_fiche_de_travail="", custom_visite_technique=""),
			]
		)
		by_name = {block["name"]: block for block in self._load()["events"]}
		self.assertTrue(by_name["EV-FDT"]["fdt"])
		self.assertFalse(by_name["EV-FDT"]["vt"])
		self.assertFalse(by_name["EV-VT"]["fdt"])
		self.assertTrue(by_name["EV-VT"]["vt"])
		self.assertFalse(by_name["EV-BARE"]["fdt"])
		self.assertFalse(by_name["EV-BARE"]["vt"])

	def test_child_rows_win_over_legacy_link(self):
		self._install(
			[_event(custom_employé="EMP-9")],
			children=[
				{
					"parent": "EV03627",
					"employee": "EMP-1",
					"employee_name": "Alice Martin",
					"color": "#e53935",
					"idx": 1,
				}
			],
		)
		payload = self._load()
		self.assertEqual([block["employee"] for block in payload["events"]], ["EMP-1"])

	def test_cancelled_hidden_by_default_even_if_query_returns_them(self):
		self._install(
			[
				_event(name="EV-OPEN", status="Open"),
				_event(name="EV-CAN", status="Cancelled", subject="Annulé"),
			]
		)
		payload = self._load()
		self.assertEqual([block["name"] for block in payload["events"]], ["EV-OPEN"])
		self.assertEqual(self.event_calls[0]["filters"][1], ["status", "in", ["Open", "Completed", "Closed"]])
		self.assertNotIn("Cancelled", self.event_calls[0]["filters"][1][2])

	def test_cancelled_stay_hidden_even_if_requested(self):
		self._install([_event(name="EV-CAN", status="Cancelled")])
		payload = self._load(statuses=["Cancelled"], include_cancelled=1)
		self.assertEqual(payload["events"], [])
		self.assertEqual(self.event_calls[0]["filters"][1][2], ["Open", "Completed", "Closed"])
		self.assertNotIn("Cancelled", payload["active_statuses"])

	def test_only_events_returned_by_get_list_are_shown(self):
		# get_list a déjà appliqué les permissions : un Event non renvoyé
		# n'est pas reconstruit à côté.
		self._install([_event(name="EV-VISIBLE", custom_employé="EMP-1")])
		payload = self._load()
		self.assertEqual([block["name"] for block in payload["events"]], ["EV-VISIBLE"])
		self.assertTrue(self.event_calls)
		for call in self.event_calls:
			self.assertIsNot(call.get("ignore_permissions"), True)

	def test_guest_is_rejected_before_any_query(self):
		frappe.session.user = "Guest"
		self._install([_event()])
		with self.assertRaises(PermissionError):
			self._load()
		self.assertEqual(self.event_calls, [])

	def test_weekly_recurrence_expands_inside_the_window(self):
		self._install(
			[
				_event(
					name="EV-REP",
					starts_on="2026-11-30 09:00:00",
					ends_on="2026-11-30 11:00:00",
					repeat_this_event=1,
					rrule="FREQ=WEEKLY;BYDAY=MO",
					custom_employé="EMP-1",
				)
			],
			employees=[{"name": "EMP-1", "employee_name": "Alice Martin", "custom_couleur": "#e53935"}],
		)
		payload = self._load(start="2026-12-07", end="2026-12-21")
		starts = [block["start"] for block in payload["events"]]
		self.assertEqual(starts, ["2026-12-07T09:00:00", "2026-12-14T09:00:00"])
		self.assertTrue(all(block["repeat"] for block in payload["events"]))
		self.assertEqual(payload["employees"][0]["event_count"], 2)

	def test_company_list_comes_from_get_list(self):
		self._install([], companies=[{"name": "Riviera"}, {"name": "Verre & Transparence"}])
		payload = self._load()
		self.assertEqual(payload["companies"], ["Riviera", "Verre & Transparence"])
		self.assertTrue(payload["can_write"])
		self.assertEqual(payload["active_statuses"], ["Open", "Completed", "Closed"])

	def test_resolve_status_filter_never_includes_cancelled(self):
		self.assertEqual(MOD.resolve_status_filter(None), ["Open", "Completed", "Closed"])
		self.assertEqual(
			MOD.resolve_status_filter(None, include_cancelled="1"),
			["Open", "Completed", "Closed"],
		)
		self.assertEqual(
			MOD.resolve_status_filter('["Open","Cancelled","Nope"]'), ["Open", "Completed", "Closed"]
		)

	def test_my_employee_is_the_session_users_employee(self):
		self._install([])
		frappe.db.get_value.return_value = {"name": "EMP-1", "employee_name": "Alice Martin"}
		payload = self._load()
		self.assertEqual(payload["my_employee"], {"name": "EMP-1", "employee_name": "Alice Martin"})

	def test_my_employee_is_null_without_a_linked_employee(self):
		self._install([])
		frappe.db.get_value.return_value = None
		self.assertIsNone(self._load()["my_employee"])

	def test_move_checks_write_and_refuses_recurrence(self):
		doc = SimpleNamespace(
			name="EV-MOVE",
			repeat_this_event=0,
			starts_on=None,
			ends_on=None,
			saved=False,
		)

		def check(perm):
			if perm != "write":
				raise PermissionError(perm)

		doc.check_permission = check
		doc.get = lambda key: getattr(doc, key)
		doc.save = lambda: setattr(doc, "saved", True)
		frappe.get_doc = lambda dt, name: doc
		moved = MOD.move_planning_event("EV-MOVE", "2026-12-02 10:00:00", "2026-12-02 12:00:00")
		self.assertTrue(doc.saved)
		self.assertEqual(moved["name"], "EV-MOVE")
		self.assertIn("2026-12-02 10:00:00", moved["starts_on"])

		denied = SimpleNamespace(name="EV-NO", repeat_this_event=0)

		def deny(perm):
			raise PermissionError("write")

		denied.check_permission = deny
		denied.get = lambda key: getattr(denied, key)
		frappe.get_doc = lambda dt, name: denied
		with self.assertRaises(PermissionError):
			MOD.move_planning_event("EV-NO", "2026-12-02 10:00:00")

		recurring = SimpleNamespace(name="EV-REP", repeat_this_event=1)
		recurring.check_permission = lambda perm: None
		recurring.get = lambda key: getattr(recurring, key)
		frappe.get_doc = lambda dt, name: recurring
		with self.assertRaises(Exception):
			MOD.move_planning_event("EV-REP::2026-12-02 09:00:00::EMP-1", "2026-12-02 10:00:00")


if __name__ == "__main__":
	unittest.main()
