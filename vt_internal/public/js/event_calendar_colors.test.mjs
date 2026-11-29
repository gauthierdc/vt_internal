// Dokos 5.61 peint les hex hors palette en color-mix pastel. Le calendrier
// Event doit reposer l'aplat employé (fond, bordure, texte lisible) sans
// setProp — setProp dans eventsSet fige la vue.

import assert from "node:assert/strict";
import fs from "node:fs";
import { after, test } from "node:test";
import vm from "node:vm";

const SRC_URL = new URL("./event_calendar.js", import.meta.url);
const src = fs.readFileSync(SRC_URL, "utf8");
const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const PASTEL = "color-mix(in oklab, #ffee00 35%, var(--surface-base))";

test("le correctif couleur ne réintroduit pas setProp ni un second eventsSet", () => {
	assert.equal(code.includes("setProp("), false);
	assert.equal(code.includes('setProp("display"'), false);
	const bindings = code.match(/cal_options\.eventsSet\s*=/g) || [];
	assert.deepEqual(bindings, ["cal_options.eventsSet ="]);
	assert.match(code, /applySolidEventColors/);
	assert.match(code, /doctype !== "Event"/);
	const css = fs.readFileSync(new URL("../css/vt_calendar.bundle.css", import.meta.url), "utf8");
	assert.match(css, /body\.vt-event-calendar-page[\s\S]*fc-event-time[\s\S]*color:\s*inherit/);
	assert.match(src, /vt-cal-emp-filter__swatch/);
});

test("luminance : texte sombre sur le jaune employé, blanc sur une couleur sombre", () => {
	const { text_color_for_hex, relative_luminance, darken_event_hex, normalize_event_hex } = api();

	assert.equal(normalize_event_hex("  #FFEE00 "), "#ffee00");
	assert.equal(normalize_event_hex("#fe0"), "#ffee00");
	assert.equal(normalize_event_hex("#FFEE00FF"), "#ffee00");
	assert.equal(normalize_event_hex("blue"), "");
	assert.equal(normalize_event_hex("color-mix(in oklab, #ffee00 35%, white)"), "");

	assert.ok(Math.abs(relative_luminance("#ffffff") - 1) < 1e-9);
	assert.equal(relative_luminance("#000000"), 0);
	assert.ok(relative_luminance("#FFEE00") > 0.7);

	assert.equal(text_color_for_hex("#FFEE00"), "#1f1f1f");
	assert.equal(text_color_for_hex("#ffffff"), "#1f1f1f");
	assert.equal(text_color_for_hex("#fe0"), "#1f1f1f");
	assert.equal(text_color_for_hex("#0b3d91"), "#ffffff");
	assert.equal(text_color_for_hex("#112233"), "#ffffff");
	assert.equal(text_color_for_hex("#000000"), "#ffffff");

	assert.equal(darken_event_hex("#FFEE00"), "#d9ca00");
	assert.ok(relative_luminance("#d9ca00") < relative_luminance("#ffee00"));
	assert.equal(darken_event_hex("#000000"), "#000000");
});

test("applique l'aplat employé et laisse un autre calendrier en pastel", () => {
	const { apply_solid_event_colors, prepare, frappe } = api();

	const yellow = pastelEvent({ color: "#FFEE00", custom_employé: "Alice" });
	const [painted] = prepare.call(
		{ doctype: "Event", event_color_style: "Arrière-plan" },
		[yellow]
	);
	assert.equal(painted, yellow);
	assert.equal(yellow.color, "#FFEE00", "le champ color (donnée) reste le hex brut");
	assert.equal(yellow.custom_employé, "Alice");
	assert.equal(yellow.backgroundColor, "#ffee00");
	assert.equal(yellow.borderColor, "#d9ca00");
	assert.equal(yellow.textColor, "#1f1f1f");
	assert.equal(String(yellow.backgroundColor).includes("color-mix"), false);

	const dark = pastelEvent({ color: "#0b3d91" });
	apply_solid_event_colors(dark, "Background");
	assert.equal(dark.backgroundColor, "#0b3d91");
	assert.equal(dark.borderColor, darkenOf("#0b3d91"));
	assert.equal(dark.textColor, "#ffffff");
	assert.equal(dark.color, "#0b3d91");

	const other = pastelEvent({ color: "#FFEE00" });
	const batch = [other];
	const returned = prepare.call({ doctype: "ToDo", event_color_style: "Background" }, batch);
	assert.equal(returned, batch);
	assert.equal(other.backgroundColor, PASTEL);
	assert.equal(other.borderColor, undefined);
	assert.equal(other.textColor, "color-mix(in oklab, #ffee00 35%, var(--ink-gray-9))");

	// En prod le bundle fournit stampPreparedEvent : la couleur doit suivre.
	frappe.vt.calendar_employees = {
		stampPreparedEvent(event) {
			event.stamped = true;
			return event;
		},
	};
	try {
		const viaStamp = pastelEvent({ color: "#FFEE00" });
		prepare.call({ doctype: "Event", event_color_style: "Background" }, [viaStamp]);
		assert.equal(viaStamp.stamped, true);
		assert.equal(viaStamp.backgroundColor, "#ffee00");
		assert.equal(viaStamp.textColor, "#1f1f1f");
		assert.equal(viaStamp.color, "#FFEE00");
	} finally {
		delete frappe.vt.calendar_employees;
	}
});

test("mode Bordure : contour pour un créneau, aplat pour la journée entière", () => {
	const { apply_solid_event_colors, frappe } = api();

	const timed = pastelEvent({
		color: "#112233",
		allDay: 0,
		start: "2026-11-27 09:00:00",
		end: "2026-11-27 11:00:00",
	});
	apply_solid_event_colors(timed, "Bordure");
	assert.equal(timed.backgroundColor, "var(--card-bg)");
	assert.equal(timed.borderColor, "#112233");
	assert.equal(timed.textColor, "var(--ink-gray-9)");
	assert.ok(timed.classNames.includes("fc-event--outlined"));
	apply_solid_event_colors(timed, "Border");
	assert.equal(timed.classNames.filter((name) => name === "fc-event--outlined").length, 1);

	const allDay = pastelEvent({
		color: "#112233",
		allDay: 1,
		start: "2026-11-27 00:00:00",
		end: "2026-11-28 00:00:00",
	});
	apply_solid_event_colors(allDay, "Border");
	assert.equal(allDay.backgroundColor, "#112233");
	assert.equal(allDay.textColor, "#ffffff");
	assert.equal(allDay.classNames.includes("fc-event--outlined"), false);

	const dateOnly = pastelEvent({
		color: "#FFEE00",
		allDay: 0,
		start: "2026-11-27",
		end: "2026-11-28",
	});
	apply_solid_event_colors(dateOnly, "Border");
	assert.equal(dateOnly.backgroundColor, "#ffee00");
	assert.equal(dateOnly.textColor, "#1f1f1f");

	const tentative = pastelEvent({
		color: "#FFEE00",
		classNames: ["timed-event", "fc-event--tentative"],
	});
	apply_solid_event_colors(tentative, "Background");
	assert.equal(tentative.backgroundColor, "var(--card-bg)");
	assert.equal(tentative.borderColor, "#ffee00");

	const named = pastelEvent({ color: "blue", backgroundColor: PASTEL, textColor: "var(--ink-blue-9)" });
	apply_solid_event_colors(named, "Background");
	assert.equal(named.backgroundColor, PASTEL);
	assert.equal(named.textColor, "var(--ink-blue-9)");

	const missing = pastelEvent({ color: "", backgroundColor: PASTEL });
	apply_solid_event_colors(missing, "Background");
	assert.equal(missing.backgroundColor, "#ffee00");
	assert.equal(missing.textColor, "#1f1f1f");

	const fromProps = pastelEvent({ color: "", extendedProps: { color: "#0b3d91" } });
	apply_solid_event_colors(fromProps, "Background");
	assert.equal(fromProps.backgroundColor, "#0b3d91");
	assert.equal(fromProps.textColor, "#ffffff");

	frappe.views.is_outlined_event = () => {
		throw new Error("Dokos indisponible");
	};
	try {
		const fallback = pastelEvent({ color: "#FFEE00" });
		apply_solid_event_colors(fallback, "Background");
		assert.equal(fallback.backgroundColor, "#ffee00");
	} finally {
		delete frappe.views.is_outlined_event;
	}

	let seenStyle = "";
	frappe.views.is_outlined_event = (style) => {
		seenStyle = style;
		return true;
	};
	try {
		const delegated = pastelEvent({ color: "#FFEE00" });
		apply_solid_event_colors(delegated, "Bordure");
		assert.equal(seenStyle, "Border");
		assert.equal(delegated.backgroundColor, "var(--card-bg)");
	} finally {
		delete frappe.views.is_outlined_event;
	}
});

test("eventDidMount peint la bordure en important, sans setProp, et ignore les autres doctypes", () => {
	const { cal, Calendar, prepare } = api();
	const styles = {};
	let setPropCalls = 0;
	cal.cal_options.eventDidMount({
		el: {
			dataset: {},
			classList: {
				contains() {
					return false;
				},
				toggle() {},
			},
			style: {
				setProperty(name, value, priority) {
					styles[name] = { value, priority };
				},
			},
		},
		event: {
			backgroundColor: "#ffee00",
			borderColor: "#d9ca00",
			textColor: "#1f1f1f",
			setProp() {
				setPropCalls += 1;
			},
		},
	});
	assert.equal(setPropCalls, 0);
	assert.deepEqual(styles["background-color"], { value: "#ffee00", priority: "important" });
	assert.deepEqual(styles.color, { value: "#1f1f1f", priority: "important" });
	assert.deepEqual(styles["border-color"], { value: "#d9ca00", priority: "important" });
	assert.deepEqual(styles["border-style"], { value: "solid", priority: "important" });

	const outlined = {};
	cal.cal_options.eventDidMount({
		el: {
			dataset: {},
			classList: {
				contains(name) {
					return name === "fc-event--outlined";
				},
				toggle() {},
			},
			style: {
				setProperty(name, value, priority) {
					outlined[name] = { value, priority };
				},
			},
		},
		event: {
			backgroundColor: "var(--card-bg)",
			borderColor: "#112233",
			textColor: "var(--ink-gray-9)",
			setProp() {
				setPropCalls += 1;
			},
		},
	});
	assert.equal(setPropCalls, 0);
	assert.equal(outlined["background-color"], undefined);

	const todo = { doctype: "ToDo" };
	Calendar.prototype.setup_options.call(todo, {});
	assert.equal(todo.cal_options.eventDidMount, undefined);

	const kept = pastelEvent({ color: "#FFEE00" });
	prepare.call({ doctype: "Event", event_color_style: "Background" }, [kept]);
	assert.equal(kept.backgroundColor, "#ffee00");
});

function pastelEvent(overrides) {
	return {
		name: "EV-1",
		color: "#FFEE00",
		backgroundColor: PASTEL,
		textColor: "color-mix(in oklab, #ffee00 35%, var(--ink-gray-9))",
		allDay: 0,
		start: "2026-11-27 09:00:00",
		end: "2026-11-27 11:00:00",
		classNames: ["timed-event"],
		custom_employé: "Alice",
		...overrides,
	};
}

function darkenOf(hex) {
	return api().darken_event_hex(hex);
}

const harness = loadEventCalendar();

function api() {
	return harness;
}

function loadEventCalendar() {
	const intervals = [];
	const timeouts = [];
	const origSetInterval = global.setInterval;
	const origSetTimeout = global.setTimeout;
	global.setInterval = (fn, ms, ...args) => {
		const id = origSetInterval(fn, ms, ...args);
		intervals.push(id);
		return id;
	};
	global.setTimeout = (fn, ms, ...args) => {
		const id = origSetTimeout(fn, ms, ...args);
		timeouts.push(id);
		return id;
	};
	global.requestAnimationFrame = (fn) => global.setTimeout(fn, 0);

	function jquery() {
		const $api = {
			length: 0,
			on() {
				return $api;
			},
			find() {
				return jquery();
			},
			each() {
				return $api;
			},
			append() {
				return $api;
			},
			prepend() {
				return $api;
			},
			text() {
				return $api;
			},
			html() {
				return "";
			},
			attr() {
				return $api;
			},
			prop() {
				return $api;
			},
			addClass() {
				return $api;
			},
			before() {
				return $api;
			},
		};
		return $api;
	}

	class Calendar {
		setup_options() {
			this.cal_options = {};
		}
		make() {}
		prepare_events(events) {
			return events || [];
		}
		get_update_args() {
			return { args: {} };
		}
		update_event() {}
		set_calendar_height() {}
	}

	const frappe = {
		provide(path) {
			let cur = globalThis;
			for (const part of String(path).split(".")) {
				if (!cur[part] || typeof cur[part] !== "object") cur[part] = {};
				cur = cur[part];
			}
		},
		views: { calendar: {}, Calendar },
		utils: {
			escape_html: (value) => String(value ?? ""),
			debounce: (fn) => fn,
		},
		router: { on() {} },
		after_ajax(fn) {
			fn();
		},
		get_route() {
			return ["List", "Event", "Calendar", "default"];
		},
		set_route() {},
		model: { can_read: () => true },
		db: { get_list: () => Promise.resolve([]) },
		call() {},
	};

	global.localStorage = {
		getItem: () => "timeGridWeek",
		setItem() {},
		removeItem() {},
	};
	global.window = globalThis;
	global.location = { pathname: "/desk/event/view/calendar" };
	global.innerWidth = 1280;
	global.frappe = frappe;
	global.$ = jquery;
	global.document = {
		body: { classList: { toggle() {} } },
	};
	global.cur_list = null;
	global.__ = (text) => text;

	vm.runInThisContext(fs.readFileSync(SRC_URL, "utf8"), { filename: "event_calendar.js" });

	const cal = { doctype: "Event" };
	Calendar.prototype.setup_options.call(cal, {});

	after(() => {
		for (const id of intervals) clearInterval(id);
		for (const id of timeouts) clearTimeout(id);
		global.setInterval = origSetInterval;
		global.setTimeout = origSetTimeout;
	});

	return {
		frappe,
		Calendar,
		cal,
		prepare: Calendar.prototype.prepare_events,
		normalize_event_hex: frappe.vt_cal_employees.normalize_event_hex,
		relative_luminance: frappe.vt_cal_employees.relative_luminance,
		text_color_for_hex: frappe.vt_cal_employees.text_color_for_hex,
		darken_event_hex: frappe.vt_cal_employees.darken_event_hex,
		apply_solid_event_colors: frappe.vt_cal_employees.apply_solid_event_colors,
	};
}
