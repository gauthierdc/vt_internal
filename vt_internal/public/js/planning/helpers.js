// Helpers purs de la page Planning (vues, filtres, couleurs, création).
// Importés par les tests Node et par le bundle Vue.

import { stackMobileTimeGrid } from "../event_calendar_employees.js";

export const PLANNING_MOBILE_MAX_PX = 768;
export const PLANNING_VIEWS = ["dayGridMonth", "timeGridWeek", "timeGridDay"];
export const STATUS_VALUES = ["Open", "Completed", "Closed", "Cancelled"];
export const DEFAULT_STATUSES = ["Open", "Completed", "Closed"];
export const STATUS_LABELS = {
	Open: "Ouvert",
	Completed: "Terminé",
	Closed: "Clôturé",
	Cancelled: "Annulé",
};

const DARK_TEXT = "#1f1f1f";
const LIGHT_TEXT = "#ffffff";
const DEFAULT_EVENT_COLOR = "#ffee00";

export function planningStorageKey(user) {
	const id = String(user || "guest").trim() || "guest";
	return `vt-planning:${id}`;
}

export function sanitizeStatuses(value) {
	if (!Array.isArray(value) || !value.length) return DEFAULT_STATUSES.slice();
	const kept = value.filter((status) => STATUS_VALUES.includes(status));
	return kept.length ? kept : DEFAULT_STATUSES.slice();
}

export function emptyPlanningState() {
	return {
		view: "",
		company: "",
		unchecked: [],
		statuses: DEFAULT_STATUSES.slice(),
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
			statuses: sanitizeStatuses(parsed.statuses),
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
		statuses: sanitizeStatuses(state.statuses),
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

export function toCalendarEvent(block, { canWrite = false } = {}) {
	if (!block) return null;
	const paint = paintBlockColor(block.color);
	const repeat = Boolean(block.repeat);
	const editable = Boolean(canWrite) && !repeat;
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
		extendedProps: {
			name: block.name || "",
			employee,
			employee_name: block.employee_name || employee,
			status: block.status || "",
			repeat,
			color: paint.backgroundColor,
			company: block.company || "",
			custom_employé: employee,
			vt_employees: employee ? [employee] : [],
		},
	};
}

export function visibleBlocks(blocks, unchecked) {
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

export function fitStackedTimeGrid(root, width) {
	if (!root || typeof root.querySelectorAll !== "function") return 0;
	const changed = stackMobileTimeGrid(root, width, 54);
	if (!(Number(width) < PLANNING_MOBILE_MAX_PX)) return changed;
	let tallest = 0;
	root.querySelectorAll(".fc-timegrid-col-events").forEach((col) => {
		let bottom = 0;
		const harnesses =
			typeof col.querySelectorAll === "function"
				? Array.from(col.querySelectorAll(".fc-timegrid-event-harness"))
				: [];
		harnesses.forEach((harness) => {
			if (!harness || !harness.style) return;
			const top = parseFloat(harness.style.top) || 0;
			const height = parseFloat(harness.style.height) || 0;
			bottom = Math.max(bottom, top + height);
			harness.style.overflow = "visible";
		});
		if (bottom && col.style) {
			col.style.minHeight = `${Math.ceil(bottom + 4)}px`;
			col.style.overflow = "visible";
			tallest = Math.max(tallest, bottom);
		}
	});
	root.querySelectorAll(
		".fc-scroller, .fc-scroller-harness, .fc-timegrid-body, .fc-view-harness, .fc-timegrid-col-frame"
	).forEach((el) => {
		if (!el || !el.style) return;
		el.style.overflow = "visible";
		const isBody =
			el.classList &&
			typeof el.classList.contains === "function" &&
			el.classList.contains("fc-timegrid-body");
		if (tallest && isBody) el.style.minHeight = `${Math.ceil(tallest + 8)}px`;
	});
	return changed;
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
