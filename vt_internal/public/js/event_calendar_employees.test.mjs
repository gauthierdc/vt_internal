import assert from "node:assert/strict";
import test from "node:test";
import {
	asEmployeeRows,
	applyEventCalendarPageClass,
	calendarLayoutOptions,
	CALENDAR_MOBILE_MAX_PX,
	collectCalendarEvents,
	DESKTOP_CALENDAR_HEIGHT,
	employeeFromInstanceId,
	employeesFromEvents,
	EVENT_CALENDAR_PAGE_CLASS,
	eventEmployee,
	eventEmployees,
	eventIsVisible,
	eventPopupSections,
	hideEventCalendarListSidebar,
	isEventCalendarRoute,
	isMobileCalendarViewport,
	mergeEmployeeRows,
	sanitizeCalendarFilters,
	serializeCalendarDate,
	stampPreparedEvent,
	planCalendarEmployeeFetch,
	beginCalendarEmployeeFetch,
	finishCalendarEmployeeFetch,
	dismissEventPopovers,
	dismissCalendarHoverCards,
	stackTimeGridHarnesses,
} from "./event_calendar_employees.js";

test("serializeCalendarDate accepts Date, moment-like, ISO and SQL strings", () => {
	assert.equal(serializeCalendarDate("2026-09-08"), "2026-09-08");
	assert.equal(serializeCalendarDate("2026-09-08 00:00:00"), "2026-09-08");
	assert.equal(serializeCalendarDate("2026-09-08T22:00:00.000Z"), "2026-09-08");
	assert.equal(serializeCalendarDate('"2026-09-14T00:00:00.000Z"'), "2026-09-14");
	assert.equal(serializeCalendarDate({ format: () => "2026-09-08" }), "2026-09-08");
	assert.equal(serializeCalendarDate(new Date(2026, 8, 8, 0, 0, 0)), "2026-09-08");
	assert.equal(serializeCalendarDate(null), "");
	assert.equal(serializeCalendarDate(""), "");
});

test("sanitizeCalendarFilters drops broken payloads and keeps Frappe tuples", () => {
	assert.deepEqual(sanitizeCalendarFilters(null), []);
	assert.deepEqual(sanitizeCalendarFilters({}), []);
	assert.deepEqual(sanitizeCalendarFilters("not-json"), []);
	assert.deepEqual(
		sanitizeCalendarFilters('[["Event","status","=","Open",false]]'),
		[["Event", "status", "=", "Open", false]]
	);
	assert.deepEqual(
		sanitizeCalendarFilters([
			["Event", "status", "=", "Open"],
			{ broken: true },
			["Event"],
		]),
		[["Event", "status", "=", "Open"]]
	);
});

test("eventEmployee reads custom_employé from EventApi shapes and instance id", () => {
	assert.equal(eventEmployee({ custom_employé: "Elmedhi Chaoui" }), "Elmedhi Chaoui");
	assert.equal(
		eventEmployee({ extendedProps: { custom_employé: "Anthony" } }),
		"Anthony"
	);
	assert.equal(
		eventEmployee({
			extendedProps: { extendedProps: { custom_employé: "Nested" } },
		}),
		"Nested"
	);
	assert.equal(
		eventEmployee({
			_def: { extendedProps: { custom_employé: "Internal" } },
		}),
		"Internal"
	);
	assert.equal(
		eventEmployee({
			id: "EV02793::2026-10-12 09:15:00::Elmedhi Chaoui",
		}),
		"Elmedhi Chaoui"
	);
	assert.equal(
		eventEmployee({
			event: { extendedProps: { custom_employé: "ViaInfo" } },
		}),
		"ViaInfo"
	);
	assert.equal(eventEmployee({ id: "EV-1::_::_" }), "");
	assert.equal(eventEmployee(null), "");
});

test("employeeFromInstanceId strips the Event name and start", () => {
	assert.equal(
		employeeFromInstanceId("EV02793::2026-10-12 09:15:00::Elmedhi Chaoui"),
		"Elmedhi Chaoui"
	);
	assert.equal(employeeFromInstanceId("EV02793::x::_"), "");
	assert.equal(employeeFromInstanceId("EV02793"), "");
});

test("employeesFromEvents groups loaded FC events even without API", () => {
	const cal = {
		fullCalendar: {
			getEvents: () => [
				{
					id: "EV-1::2026-09-08 09:00:00::Elmedhi Chaoui",
					extendedProps: { custom_employé: "Elmedhi Chaoui", color: "#111" },
					backgroundColor: "#111",
				},
				{
					id: "EV-2::2026-09-08 10:00:00::Anthony",
					custom_employé: "Anthony",
					color: "#222",
				},
				{
					id: "EV-1::2026-09-08 09:00:00::Elmedhi Chaoui",
					extendedProps: { custom_employé: "Elmedhi Chaoui" },
				},
			],
		},
	};
	const rows = employeesFromEvents(cal);
	const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
	assert.equal(byName["Elmedhi Chaoui"].event_count, 2);
	assert.equal(byName.Anthony.event_count, 1);
	assert.equal(byName["Elmedhi Chaoui"].color, "#111");
});

test("collectCalendarEvents prefers an explicit eventsSet payload, even if empty", () => {
	const cal = {
		fullCalendar: {
			getEvents: () => [{ id: "stale", custom_employé: "Old" }],
		},
	};
	assert.equal(collectCalendarEvents(cal, []).length, 0);
	assert.equal(collectCalendarEvents(cal)[0].custom_employé, "Old");
});

test("employeesFromEvents uses eventsSet hint when getEvents is missing", () => {
	const rows = employeesFromEvents({ fullCalendar: {} }, [
		{ id: "EV-9::s::Solène", extendedProps: { custom_employé: "Solène" } },
	]);
	assert.equal(rows.length, 1);
	assert.equal(rows[0].name, "Solène");
});

test("mergeEmployeeRows keeps event-derived list and enriches from API", () => {
	const fromEvents = [
		{ name: "EMP-1", employee_name: "EMP-1", color: "#aaa", event_count: 3 },
	];
	const fromApi = [
		{ name: "EMP-1", employee_name: "Alice", color: "#abc", event_count: 3 },
		{ name: "EMP-2", employee_name: "Bob", color: "#def", event_count: 1 },
	];
	const merged = mergeEmployeeRows(fromEvents, fromApi);
	assert.equal(merged.length, 1);
	assert.equal(merged[0].employee_name, "Alice");
	assert.equal(merged[0].color, "#abc");
	assert.deepEqual(mergeEmployeeRows([], fromApi), fromApi);
	assert.deepEqual(mergeEmployeeRows(fromEvents, []), fromEvents);
});

test("asEmployeeRows ignores non-array API payloads", () => {
	assert.deepEqual(asEmployeeRows([{ name: "A" }]), [{ name: "A" }]);
	assert.deepEqual(asEmployeeRows('[{"name":"A"}]'), [{ name: "A" }]);
	assert.deepEqual(asEmployeeRows({ message: [] }), []);
	assert.deepEqual(asEmployeeRows(null), []);
});

test("eventEmployees lists every assignee and eventIsVisible keeps the block if one remains", () => {
	const ev = { extendedProps: { vt_employees: ["Alice", "Bob"], custom_employé: "Alice" } };
	assert.deepEqual(eventEmployees(ev), ["Alice", "Bob"]);
	const hidden = new Set(["Alice"]);
	assert.equal(
		eventIsVisible(ev, (name) => !hidden.has(name || "")),
		true
	);
	hidden.add("Bob");
	assert.equal(
		eventIsVisible(ev, (name) => !hidden.has(name || "")),
		false
	);
	assert.deepEqual(eventEmployees({ custom_employé: "Alice" }), ["Alice"]);
});

test("employeesFromEvents counts one multi-employee event once per person", () => {
	const rows = employeesFromEvents(null, [
		{
			id: "EV03634",
			extendedProps: { vt_employees: ["Alice", "Bob"] },
			backgroundColor: "#abc",
		},
	]);
	const byName = Object.fromEntries(rows.map((row) => [row.name, row]));
	assert.equal(byName.Alice.event_count, 1);
	assert.equal(byName.Bob.event_count, 1);
});

test("eventPopupSections links the fiche de travail and the visite", () => {
	const sections = eventPopupSections(
		{ custom_fiche_de_travail: "FT-1", custom_visite_technique: "VT-9" },
		(text) => text
	);
	assert.equal(sections.length, 1);
	assert.equal(sections[0].label, "Interventions");
	assert.deepEqual(
		sections[0].cards.map((card) => [card.doctype, card.docname]),
		[
			["Fiche de travail", "FT-1"],
			["Visite Technique", "VT-9"],
		]
	);
	assert.deepEqual(eventPopupSections({ subject: "sans lien" }), []);
});

test("stampPreparedEvent keeps custom_employé on the event and in extendedProps", () => {
	const stamped = stampPreparedEvent({
		name: "EV-1",
		calendar_instance_id: "EV-1::2026-09-08 09:00:00::Elmedhi Chaoui",
		custom_employé: "Elmedhi Chaoui",
		color: "#111",
	});
	assert.equal(stamped.id, "EV-1::2026-09-08 09:00:00::Elmedhi Chaoui");
	assert.equal(stamped.custom_employé, "Elmedhi Chaoui");
	assert.equal(stamped.extendedProps.custom_employé, "Elmedhi Chaoui");
	assert.equal(stamped.extendedProps.name, "EV-1");
	assert.equal(stamped.extendedProps.vt_employees[0], "Elmedhi Chaoui");
	assert.equal(stamped.url, undefined);
	assert.equal(eventEmployee(stamped), "Elmedhi Chaoui");
});

test("stampPreparedEvent does not turn the block into a link", () => {
	const stamped = stampPreparedEvent(
		{ name: "EV03634", custom_employé: "EMP-1", vt_employees: ["EMP-1", "EMP-2"] },
		{ eventFormHref: () => "/app/event/EV03634" }
	);
	assert.equal(stamped.url, undefined);
	assert.equal(stamped.id, "EV03634");
	assert.deepEqual(stamped.vt_employees, ["EMP-1", "EMP-2"]);
});

test("isEventCalendarRoute accepts List/Event/Calendar only", () => {
	assert.equal(isEventCalendarRoute(["List", "Event", "Calendar"]), true);
	assert.equal(isEventCalendarRoute(["list", "event", "calendar", "default"]), true);
	assert.equal(isEventCalendarRoute(["List", "Event", "List"]), false);
	assert.equal(isEventCalendarRoute(["Form", "Event", "EV-1"]), false);
	assert.equal(isEventCalendarRoute(["List", "Event"]), false);
	assert.equal(isEventCalendarRoute(null), false);
});

test("calendarLayoutOptions uses auto height on phone and 100svh on desktop", () => {
	assert.equal(isMobileCalendarViewport(375), true);
	assert.equal(isMobileCalendarViewport(CALENDAR_MOBILE_MAX_PX), false);
	assert.deepEqual(calendarLayoutOptions(390), { height: "auto", expandRows: false });
	assert.deepEqual(calendarLayoutOptions(1280), {
		height: DESKTOP_CALENDAR_HEIGHT,
		expandRows: true,
	});
});

test("applyEventCalendarPageClass toggles the desk body class", () => {
	const classes = new Set();
	const doc = {
		body: {
			classList: {
				toggle(name, on) {
					if (on) classes.add(name);
					else classes.delete(name);
				},
				contains(name) {
					return classes.has(name);
				},
			},
		},
	};
	assert.equal(applyEventCalendarPageClass(doc, true), true);
	assert.equal(classes.has(EVENT_CALENDAR_PAGE_CLASS), true);
	assert.equal(applyEventCalendarPageClass(doc, false), false);
	assert.equal(classes.has(EVENT_CALENDAR_PAGE_CLASS), false);
});

test("hideEventCalendarListSidebar closes list overlay and unlocks html scroll", () => {
	const overlay = {
		classList: {
			opened: true,
			remove(name) {
				if (name === "opened") this.opened = false;
			},
		},
	};
	const closer = {
		removed: false,
		remove() {
			this.removed = true;
		},
	};
	const section = {
		classList: {
			opened: true,
			remove(name) {
				if (name === "opened") this.opened = false;
			},
		},
		querySelector(sel) {
			if (sel === ".overlay-sidebar") return overlay;
			if (sel === ".close-sidebar") return closer;
			return null;
		},
	};
	const wrapper = {
		classList: {
			added: new Set(),
			add(name) {
				this.added.add(name);
			},
		},
	};
	const root = {
		documentElement: { style: { overflowY: "hidden" } },
		body: { style: { overflow: "hidden", overflowY: "hidden" } },
		querySelectorAll(sel) {
			if (sel === ".layout-side-section") return [section];
			if (sel.includes("page-container")) return [wrapper];
			return [];
		},
	};

	const result = hideEventCalendarListSidebar(root);
	assert.equal(result.hidden, 1);
	assert.equal(result.overflowRestored, true);
	assert.equal(section.classList.opened, false);
	assert.equal(overlay.classList.opened, false);
	assert.equal(closer.removed, true);
	assert.equal(root.documentElement.style.overflowY, "");
	assert.equal(wrapper.classList.added.has("no-list-sidebar"), true);
});

test("planCalendarEmployeeFetch collapses a burst on the same range", () => {
	const book = { fetchedKey: "", inflightKey: "", queuedKey: "" };
	const key = "2026-09-01|2026-09-07|[]";
	assert.equal(planCalendarEmployeeFetch(book, ""), "skip");
	assert.equal(planCalendarEmployeeFetch(book, key), "schedule");
	book.queuedKey = key;
	assert.equal(planCalendarEmployeeFetch(book, key), "skip");
	assert.equal(beginCalendarEmployeeFetch(book, key), true);
	assert.equal(book.inflightKey, key);
	assert.equal(book.queuedKey, "");
	assert.equal(planCalendarEmployeeFetch(book, key), "skip");
	assert.equal(beginCalendarEmployeeFetch(book, key), false);
	finishCalendarEmployeeFetch(book, key, false);
	assert.equal(book.inflightKey, "");
	assert.equal(book.fetchedKey, "");
	assert.equal(planCalendarEmployeeFetch(book, key), "schedule");
	assert.equal(beginCalendarEmployeeFetch(book, key), true);
	finishCalendarEmployeeFetch(book, key, true);
	assert.equal(book.fetchedKey, key);
	assert.equal(planCalendarEmployeeFetch(book, key), "skip");
	assert.equal(planCalendarEmployeeFetch(book, "2026-09-08|2026-09-14|[]"), "schedule");
});

test("stackTimeGridHarnesses empile les blocs du même créneau en pleine largeur", () => {
	function harness(top, left) {
		return {
			style: { left: `${left}%`, right: "0px", top: `${top}px`, bottom: "-40px" },
			parentElement: { getBoundingClientRect: () => ({ top: 0 }) },
			getBoundingClientRect: () => ({ top, bottom: top + 80, left, right: left + 40 }),
		};
	}
	const sameSlot = [harness(100, 0), harness(100, 50), harness(100, 70)];
	const other = harness(400, 0);
	const slice = 80 / 3;
	assert.equal(stackTimeGridHarnesses(sameSlot.concat(other)), 3);
	sameSlot.forEach((item, index) => {
		assert.equal(item.style.left, "0px");
		assert.equal(item.style.width, "100%");
		assert.equal(item.style.top, `${100 + index * slice}px`);
		assert.ok(parseFloat(item.style.height) >= 22);
	});
	assert.equal(other.style.left, "0%");
	assert.equal(stackTimeGridHarnesses([harness(0, 0)]), 0);
});

test("dismissCalendarHoverCards ferme la carte Dokos et retire le panneau", () => {
	const closed = [];
	const trigger = { className: "fc-event" };
	const panel = {
		className: "es-popover es-hover-card",
		removed: false,
		remove() {
			this.removed = true;
		},
	};
	const root = {
		querySelectorAll(sel) {
			if (sel === ".fc-event") return [trigger];
			if (sel === ".es-hover-card, .calendar-hover-card") return [panel];
			return [];
		},
	};
	const jquery = (el) => ({
		data(key) {
			assert.equal(el, trigger);
			assert.equal(key, "es-hover-card");
			return {
				close() {
					closed.push(el);
				},
			};
		},
	});
	assert.equal(dismissCalendarHoverCards(root, jquery), 2);
	assert.deepEqual(closed, [trigger]);
	assert.equal(panel.removed, true);
	assert.equal(dismissCalendarHoverCards(null), 0);
});

test("dismissEventPopovers removes the popover and a leftover evp-section", () => {
	const removed = [];
	const section = {
		className: "evp-section",
		hidden: true,
		closest() {
			return null;
		},
		remove() {
			removed.push(this);
		},
	};
	const popover = {
		className: "popover evp",
		_evpPopover: {
			closed: false,
			close() {
				this.closed = true;
			},
		},
		closest(sel) {
			return sel === ".evp" ? this : null;
		},
		remove() {
			removed.push(this);
		},
	};
	const root = {
		querySelectorAll(sel) {
			assert.equal(sel, ".evp, .evp-section");
			return [popover, section];
		},
	};
	assert.equal(dismissEventPopovers(root), 2);
	assert.equal(popover._evpPopover.closed, true);
	assert.deepEqual(removed, [popover, section]);
	assert.equal(dismissEventPopovers(null), 0);
});
