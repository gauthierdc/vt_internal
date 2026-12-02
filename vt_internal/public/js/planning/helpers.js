// Helpers purs de la page Planning (vues, filtres, couleurs, création).
// Importés par les tests Node et par le bundle Vue.

export const PLANNING_MOBILE_MAX_PX = 768;
export const PLANNING_VIEWS = ["dayGridMonth", "timeGridWeek", "timeGridDay"];

const DARK_TEXT = "#1f1f1f";
const LIGHT_TEXT = "#ffffff";
const DEFAULT_EVENT_COLOR = "#ffee00";

/**
 * Affichage d'un Event à plusieurs employés.
 * false (A) : un bloc plein par employé, côte à côte sur le vrai créneau.
 * true (B) : un seul bloc par événement, fond en bandes dures de leurs couleurs.
 * Pour basculer après choix : passer cette constante à true.
 */
export const GROUP_SAME_SLOT_BLOCKS = false;
export const GROUPED_FALLBACK_COLOR = "#5c6b7a";
export const SELECT_LONG_PRESS_MS = 300;

export function groupSameSlotEnabled() {
	if (typeof globalThis !== "undefined" && typeof globalThis.__VT_PLANNING_GROUP === "boolean") {
		return globalThis.__VT_PLANNING_GROUP;
	}
	return GROUP_SAME_SLOT_BLOCKS;
}

export function planningStorageKey(user) {
	const id = String(user || "guest").trim() || "guest";
	return `vt-planning:${id}`;
}

export function emptyPlanningState() {
	return {
		view: "",
		company: "",
		unchecked: [],
		mine: false,
		date: "",
	};
}

export function loadPlanningState(storage, user) {
	const empty = emptyPlanningState();
	if (!storage || typeof storage.getItem !== "function") return empty;
	try {
		const raw = storage.getItem(planningStorageKey(user));
		if (!raw) return empty;
		const parsed = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object") return empty;
		return {
			view: PLANNING_VIEWS.includes(parsed.view) ? parsed.view : "",
			company: typeof parsed.company === "string" ? parsed.company : "",
			unchecked: Array.isArray(parsed.unchecked)
				? parsed.unchecked.map((item) => String(item))
				: [],
			mine: parsed.mine === true,
			date:
				typeof parsed.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)
					? parsed.date
					: "",
		};
	} catch (_e) {
		return empty;
	}
}

export function savePlanningState(storage, user, state) {
	if (!storage || typeof storage.setItem !== "function" || !state) return false;
	const payload = {
		view: PLANNING_VIEWS.includes(state.view) ? state.view : "",
		company: state.company || "",
		unchecked: Array.isArray(state.unchecked)
			? state.unchecked.map((item) => String(item))
			: [],
		mine: state.mine === true,
		date:
			typeof state.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(state.date)
				? state.date
				: "",
	};
	try {
		storage.setItem(planningStorageKey(user), JSON.stringify(payload));
		return true;
	} catch (_e) {
		return false;
	}
}

export function initialPlanningView(width, savedView) {
	if (PLANNING_VIEWS.includes(savedView)) return savedView;
	const viewport = Number(width);
	if (Number.isFinite(viewport) && viewport < PLANNING_MOBILE_MAX_PX) return "timeGridDay";
	return "timeGridWeek";
}

export function normalizeHex(color) {
	if (typeof color !== "string") return "";
	const trimmed = color.trim();
	if (!trimmed || trimmed.charAt(0) !== "#") return "";
	let body = trimmed.slice(1);
	if (/^[0-9a-fA-F]{3}$/.test(body) || /^[0-9a-fA-F]{4}$/.test(body)) {
		body = body
			.split("")
			.map((ch) => ch + ch)
			.join("");
	}
	if (/^[0-9a-fA-F]{8}$/.test(body)) body = body.slice(0, 6);
	if (!/^[0-9a-fA-F]{6}$/.test(body)) return "";
	return "#" + body.toLowerCase();
}

function channelLuminance(hex, start) {
	const value = parseInt(hex.slice(start, start + 2), 16) / 255;
	return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(color) {
	const hex = normalizeHex(color);
	if (!hex) return 0;
	return (
		0.2126 * channelLuminance(hex, 1) +
		0.7152 * channelLuminance(hex, 3) +
		0.0722 * channelLuminance(hex, 5)
	);
}

function contrastRatio(a, b) {
	const hi = Math.max(a, b);
	const lo = Math.min(a, b);
	return (hi + 0.05) / (lo + 0.05);
}

export function textColorForHex(color) {
	const hex = normalizeHex(color) || DEFAULT_EVENT_COLOR;
	const luminance = relativeLuminance(hex);
	const onDark = contrastRatio(luminance, relativeLuminance(DARK_TEXT));
	const onLight = contrastRatio(luminance, 1);
	return onDark >= onLight ? DARK_TEXT : LIGHT_TEXT;
}

export function darkenHex(color) {
	const hex = normalizeHex(color);
	if (!hex) return "";
	const factor = 0.85;
	const channel = (start) => {
		const value = Math.max(
			0,
			Math.min(255, Math.round(parseInt(hex.slice(start, start + 2), 16) * factor))
		);
		return value.toString(16).padStart(2, "0");
	};
	return "#" + channel(1) + channel(3) + channel(5);
}

export function paintBlockColor(color) {
	const hex = normalizeHex(color) || DEFAULT_EVENT_COLOR;
	return {
		backgroundColor: hex,
		borderColor: darkenHex(hex),
		textColor: textColorForHex(hex),
	};
}

export function stripeBackground(colors) {
	const stops = [];
	(colors || []).forEach((color) => {
		const hex = normalizeHex(color);
		if (hex && stops.indexOf(hex) === -1) stops.push(hex);
	});
	const used = stops.length ? stops : [GROUPED_FALLBACK_COLOR];
	if (used.length === 1) return used[0];
	const step = 100 / used.length;
	const parts = used.map((color, index) => {
		const start = (index * step).toFixed(4);
		const end = ((index + 1) * step).toFixed(4);
		return `${color} ${start}% ${end}%`;
	});
	return `linear-gradient(to right, ${parts.join(", ")})`;
}

export function toCalendarEvent(block, { canWrite = false } = {}) {
	if (!block) return null;
	const people = Array.isArray(block.people) ? block.people : [];
	const grouped = Boolean(block.grouped) && people.length > 1;
	const stripe = grouped ? stripeBackground(people.map((person) => person.color)) : "";
	const paint = grouped
		? {
				backgroundColor: stripe.startsWith("linear") ? GROUPED_FALLBACK_COLOR : stripe,
				borderColor: "#1f272e",
				textColor: LIGHT_TEXT,
		  }
		: paintBlockColor(block.color);
	const repeat = Boolean(block.repeat);
	const editable = Boolean(canWrite) && !repeat && !grouped;
	const employee = block.employee || "";
	return {
		id: block.id || block.name,
		title: block.title || block.name || "",
		start: block.start,
		end: block.end,
		allDay: Boolean(block.allDay),
		backgroundColor: paint.backgroundColor,
		borderColor: paint.borderColor,
		textColor: paint.textColor,
		editable,
		startEditable: editable,
		durationEditable: editable,
		classNames: grouped ? ["vt-fc-group"] : [],
		extendedProps: {
			name: block.name || "",
			employee,
			employee_name: block.employee_name || employee,
			status: block.status || "",
			repeat,
			grouped,
			people,
			stripe: stripe.startsWith("linear") ? stripe : "",
			fdt: Boolean(block.fdt),
			vt: Boolean(block.vt),
			color: paint.backgroundColor,
			company: block.company || "",
			custom_employé: employee,
			vt_employees: people.length
				? people.map((person) => person.employee).filter(Boolean)
				: employee
				? [employee]
				: [],
		},
	};
}

export function groupSameSlotBlocks(blocks) {
	const groups = new Map();
	const order = [];
	(blocks || []).forEach((block) => {
		if (!block) return;
		const key = [
			block.name || "",
			block.start || "",
			block.end || "",
			block.allDay ? "1" : "0",
		].join("|");
		if (!groups.has(key)) {
			groups.set(key, []);
			order.push(key);
		}
		groups.get(key).push(block);
	});
	return order.map((key) => {
		const group = groups.get(key);
		const people = group.map((block) => ({
			employee: block.employee || "",
			employee_name: block.employee_name || block.employee || "",
			color: normalizeHex(block.color) || GROUPED_FALLBACK_COLOR,
		}));
		if (group.length === 1) return { ...group[0], people, grouped: false };
		const first = group[0];
		return {
			...first,
			id: `${first.name || "event"}::${first.start || ""}::group`,
			grouped: true,
			people,
			employee: "",
			employee_name: people
				.map((person) => person.employee_name)
				.filter(Boolean)
				.join(", "),
			color: GROUPED_FALLBACK_COLOR,
		};
	});
}

export function blocksForDisplay(blocks, options = {}) {
	const group = typeof options.group === "boolean" ? options.group : groupSameSlotEnabled();
	return group ? groupSameSlotBlocks(blocks) : blocks || [];
}

/** "form" si ni fiche ni visite, sinon "drawer". Les drapeaux viennent du payload. */
export function eventClickAction(source) {
	const bag = source && source.extendedProps ? source.extendedProps : source || {};
	return bag.fdt || bag.vt ? "drawer" : "form";
}

export function visibleBlocks(blocks, unchecked, options = {}) {
	const mine = Boolean(options && options.mine);
	const myEmployee = options && options.myEmployee ? String(options.myEmployee) : "";
	if (mine && myEmployee) {
		return (blocks || []).filter((block) => block && (block.employee || "") === myEmployee);
	}
	const hidden = unchecked instanceof Set ? unchecked : new Set(unchecked || []);
	return (blocks || []).filter((block) => block && !hidden.has(block.employee || ""));
}

export function soleEmployee(rows, unchecked) {
	const hidden = unchecked instanceof Set ? unchecked : new Set(unchecked || []);
	const visible = (rows || []).filter((row) => row && row.name && !hidden.has(row.name));
	return visible.length === 1 ? visible[0].name : "";
}

export function formatFrappeDateTime(value) {
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) return "";
	const pad = (n) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
		date.getHours()
	)}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export function selectionGestureOptions(width) {
	const mobile = Number(width) < PLANNING_MOBILE_MAX_PX;
	return {
		selectable: true,
		selectLongPressDelay: SELECT_LONG_PRESS_MS,
		selectMinDistance: mobile ? 8 : 0,
		tapCreatesHour: mobile,
	};
}

export function employeeForNewEvent({ mine, myEmployee, rows, unchecked } = {}) {
	if (mine && myEmployee) return String(myEmployee);
	return soleEmployee(rows, unchecked);
}

export function creationFromPointer({
	start,
	end,
	allDay = false,
	tap = false,
	company,
	employee,
} = {}) {
	const begin = start instanceof Date ? start : new Date(start);
	let finish = end == null ? null : end instanceof Date ? end : new Date(end);
	const day = Boolean(allDay);
	if (day) {
		if (!finish || Number.isNaN(finish.getTime())) finish = new Date(begin.getTime() + DAY_MS);
	} else if (tap || !finish || Number.isNaN(finish.getTime())) {
		finish = new Date(begin.getTime() + HOUR_MS);
	}
	return newEventOptions({ start: begin, end: finish, allDay: day, company, employee });
}

export function newEventOptions({ start, end, allDay, company, employee } = {}) {
	const opts = {
		starts_on: allDay ? formatFrappeDateTime(start).slice(0, 10) : formatFrappeDateTime(start),
		ends_on: allDay ? formatFrappeDateTime(end).slice(0, 10) : formatFrappeDateTime(end),
		all_day: allDay ? 1 : 0,
	};
	if (company) opts.custom_company = company;
	if (employee) opts.custom_employé = employee;
	return opts;
}

function minutesOf(value) {
	const text = String(value || "");
	const match = text.match(/(?:T| )(\d{2}):(\d{2})/);
	if (!match) return null;
	return Number(match[1]) * 60 + Number(match[2]);
}

function formatMinutes(mins) {
	const clamped = Math.max(0, Math.min(24 * 60, mins));
	const hours = String(Math.floor(clamped / 60)).padStart(2, "0");
	const minutes = String(clamped % 60).padStart(2, "0");
	return `${hours}:${minutes}:00`;
}

export function slotBounds(blocks) {
	let min = 7 * 60;
	let max = 19 * 60;
	(blocks || []).forEach((block) => {
		if (!block || block.allDay) return;
		const start = minutesOf(block.start);
		const end = minutesOf(block.end);
		if (start != null && start < min) min = Math.floor(start / 60) * 60;
		if (end != null && end > max) max = Math.ceil(end / 60) * 60;
	});
	if (max <= min) max = Math.min(24 * 60, min + 120);
	return { slotMinTime: formatMinutes(min), slotMaxTime: formatMinutes(max) };
}

export function employeeFilterLabel(rows, unchecked, translate) {
	const __t = typeof translate === "function" ? translate : (text) => text;
	const list = Array.isArray(rows) ? rows : [];
	if (!list.length) return __t("Aucun");
	const hidden = unchecked instanceof Set ? unchecked : new Set(unchecked || []);
	const selected = list.filter((row) => !hidden.has(row.name || ""));
	if (selected.length === list.length) return __t("Tous");
	if (!selected.length) return __t("Aucun");
	if (selected.length === 1)
		return selected[0].employee_name || selected[0].name || __t("Sans employé");
	return __t("{0} pers.").replace("{0}", String(selected.length));
}
