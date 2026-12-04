// Helpers purs du filtre Employés (calendrier Event).
// Importés par les tests Node et attachés sur frappe.vt.calendar_employees.

import { restoreDeskPageScroll } from "./vt_desk_mobile_scroll.js";

const NONE = "__none__";
const EMP_KEYS = ["custom_employé", "custom_employe", "custom_employee"];

export function serializeCalendarDate(value) {
	if (value == null || value === "") return "";
	if (typeof value === "object" && typeof value.format === "function") {
		try {
			const formatted = value.format("YYYY-MM-DD");
			if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
		} catch (_e) {
			/* moment-like invalide */
		}
	}
	if (typeof value === "string") {
		const trimmed = value.trim().replace(/^["']|["']$/g, "");
		const iso = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
		if (iso) return iso[1];
	}
	if (value instanceof Date && !Number.isNaN(value.getTime())) {
		const y = value.getFullYear();
		const m = String(value.getMonth() + 1).padStart(2, "0");
		const d = String(value.getDate()).padStart(2, "0");
		return `${y}-${m}-${d}`;
	}
	return "";
}

export function sanitizeCalendarFilters(raw) {
	if (raw == null || raw === "" || raw === false) return [];
	let value = raw;
	if (typeof value === "string") {
		try {
			value = JSON.parse(value);
		} catch (_e) {
			return [];
		}
	}
	if (!Array.isArray(value)) return [];
	return value.filter((row) => {
		if (Array.isArray(row)) return row.length >= 3 && row[1] != null && row[2] != null;
		if (row && typeof row === "object") return Boolean(row.fieldname && row.operator);
		return false;
	});
}

function readEmployeeField(obj) {
	if (!obj || typeof obj !== "object") return "";
	for (const key of EMP_KEYS) {
		const val = obj[key];
		if (val != null && String(val).trim()) return String(val).trim();
	}
	return "";
}

export function employeeFromInstanceId(id) {
	if (id == null) return "";
	let text = String(id);
	try {
		text = decodeURIComponent(text);
	} catch (_e) {
		/* déjà décodé */
	}
	if (text.indexOf("::") === -1) return "";
	const parts = text.split("::");
	if (parts.length < 3) return "";
	const emp = parts.slice(2).join("::").trim();
	if (!emp || emp === "_") return "";
	return emp;
}

function readEmployeeList(obj) {
	if (!obj || typeof obj !== "object" || !Array.isArray(obj.vt_employees)) return null;
	const ids = [];
	obj.vt_employees.forEach((value) => {
		const text = String(value || "").trim();
		if (text && ids.indexOf(text) === -1) ids.push(text);
	});
	return ids;
}

export function eventEmployees(ev) {
	if (!ev) return [];
	if (ev.event && ev.event !== ev) return eventEmployees(ev.event);
	const bags = [
		ev,
		ev.extendedProps,
		ev.extendedProps && ev.extendedProps.extendedProps,
		ev._def && ev._def.extendedProps,
	];
	if (typeof ev.toPlainObject === "function") {
		try {
			bags.push(ev.toPlainObject());
		} catch (_e) {
			/* EventApi incomplet */
		}
	}
	for (const bag of bags) {
		const list = readEmployeeList(bag);
		if (list) return list;
	}
	const one = eventEmployee(ev);
	return one ? [one] : [];
}

export function eventIsVisible(ev, isVisible) {
	const emps = eventEmployees(ev);
	if (!emps.length) return isVisible("");
	return emps.some((name) => isVisible(name));
}

export function eventEmployee(ev) {
	if (!ev) return "";
	if (ev.event && ev.event !== ev) return eventEmployee(ev.event);
	const bags = [
		ev,
		ev.extendedProps,
		ev.extendedProps && ev.extendedProps.extendedProps,
		ev._def && ev._def.extendedProps,
	];
	if (typeof ev.toPlainObject === "function") {
		try {
			bags.push(ev.toPlainObject());
		} catch (_e) {
			/* EventApi incomplet */
		}
	}
	for (const bag of bags) {
		const found = readEmployeeField(bag);
		if (found) return found;
	}
	const instanceId =
		ev.calendar_instance_id ||
		(ev.extendedProps && ev.extendedProps.calendar_instance_id) ||
		(ev._def && ev._def.extendedProps && ev._def.extendedProps.calendar_instance_id) ||
		ev.id;
	return employeeFromInstanceId(instanceId);
}

export function collectCalendarEvents(cal, hint) {
	if (Array.isArray(hint)) return hint;
	const fc = cal && cal.fullCalendar;
	if (!fc) return [];
	const apis = [fc, fc.calendar];
	for (const api of apis) {
		if (!api || typeof api.getEvents !== "function") continue;
		try {
			const list = api.getEvents();
			if (Array.isArray(list) && list.length) return list;
		} catch (_e) {
			/* wrapper FC incomplet */
		}
	}
	return Array.isArray(hint) ? hint : [];
}

export function employeesFromEvents(cal, hint, unassignedLabel = "Sans employé") {
	const events = collectCalendarEvents(cal, hint);
	if (!events.length) return [];
	const counts = new Map();
	const colors = new Map();
	events.forEach((ev) => {
		const emps = eventEmployees(ev);
		const keys = emps.length ? emps : [NONE];
		const seen = new Set();
		keys.forEach((name) => {
			const key = name || NONE;
			if (seen.has(key)) return;
			seen.add(key);
			counts.set(key, (counts.get(key) || 0) + 1);
			if (!colors.has(key)) {
				const xp = (ev && ev.extendedProps) || {};
				const color = ev.backgroundColor || xp.color || ev.color;
				if (color) colors.set(key, color);
			}
		});
	});
	return Array.from(counts.entries()).map(([key, event_count]) => ({
		name: key === NONE ? "" : key,
		employee_name: key === NONE ? unassignedLabel : key,
		color: colors.get(key) || "#94a3b8",
		event_count,
	}));
}

export function mergeEmployeeRows(fromEvents, fromApi) {
	const events = Array.isArray(fromEvents) ? fromEvents : [];
	const api = Array.isArray(fromApi) ? fromApi : [];
	if (!events.length) return api;
	const apiByKey = {};
	api.forEach((row) => {
		if (!row) return;
		apiByKey[row.name || NONE] = row;
	});
	return events.map((row) => {
		const extra = apiByKey[row.name || NONE];
		if (!extra) return row;
		return {
			...row,
			employee_name: extra.employee_name || row.employee_name,
			color: extra.color || row.color,
			event_count: row.event_count != null ? row.event_count : extra.event_count,
		};
	});
}

export function asEmployeeRows(message) {
	if (Array.isArray(message)) return message;
	if (typeof message === "string") {
		try {
			const parsed = JSON.parse(message);
			return Array.isArray(parsed) ? parsed : [];
		} catch (_e) {
			return [];
		}
	}
	return [];
}

export function stampPreparedEvent(d, options = {}) {
	const eventDocName = options.eventDocName;
	if (!d || typeof d !== "object") return d;
	const rawName = d.name || d.id || "";
	const name = eventDocName ? eventDocName(rawName) : String(rawName).split("::")[0];
	if (name) d.name = name;
	// Pas d'url : un <a href> navigue au clic et empêche le popover Dokos
	// (le seul handler) de s'ouvrir. L'id reste le name du document.
	if (d.calendar_instance_id) d.id = d.calendar_instance_id;
	else if (name) d.id = name;
	const emps = eventEmployees(d);
	d.vt_employees = emps;
	d.custom_employé = emps[0] || "";
	d.extendedProps = Object.assign({}, d.extendedProps, {
		custom_employé: d.custom_employé,
		vt_employees: emps,
		calendar_instance_id: d.calendar_instance_id || "",
		name: name || d.name,
	});
	return d;
}

/**
 * Un burst de get_calendar_employees (datesSet + bind + refetch) ne part
 * qu'une fois par plage. "schedule" = armer le fetch, "skip" = déjà en cours
 * ou déjà reçu pour cette clé.
 */
export function planCalendarEmployeeFetch(book, rangeKey) {
	if (!book || !rangeKey) return "skip";
	if (
		book.fetchedKey === rangeKey ||
		book.inflightKey === rangeKey ||
		book.queuedKey === rangeKey
	) {
		return "skip";
	}
	return "schedule";
}

export function beginCalendarEmployeeFetch(book, rangeKey) {
	if (!book || !rangeKey) return false;
	if (book.fetchedKey === rangeKey || book.inflightKey === rangeKey) return false;
	book.queuedKey = "";
	book.inflightKey = rangeKey;
	return true;
}

export function finishCalendarEmployeeFetch(book, rangeKey, ok) {
	if (!book) return;
	if (book.inflightKey === rangeKey) book.inflightKey = "";
	if (ok) book.fetchedKey = rangeKey;
}

/**
 * Ferme le popover Dokos (`.evp`) et les sections laissées dans le DOM
 * (`.evp-section`, parfois `hidden`) quand on quitte le calendrier.
 */
/**
 * Sur un téléphone, FullCalendar met les blocs du même créneau côte à côte.
 * Cinq employés dépassent le bord droit. On les empile, pleine largeur,
 * dans la hauteur du créneau (au moins 22px chacun).
 */
export function stackTimeGridHarnesses(harnesses, minHeight = 22) {
	if (!Array.isArray(harnesses) || harnesses.length < 2) return 0;
	const MIN = Number(minHeight) >= 16 ? Number(minHeight) : 22;
	const groups = new Map();
	harnesses.forEach((harness) => {
		if (!harness || typeof harness.getBoundingClientRect !== "function" || !harness.style)
			return;
		const rect = harness.getBoundingClientRect();
		const key = String(Math.round(rect.top));
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key).push({ harness, rect });
	});
	let changed = 0;
	groups.forEach((group) => {
		if (group.length < 2) return;
		const top = Math.min(...group.map((item) => item.rect.top));
		const bottom = Math.max(...group.map((item) => item.rect.bottom));
		const slice = Math.max(MIN, (bottom - top) / group.length);
		const parent = group[0].harness.parentElement;
		const origin =
			parent && typeof parent.getBoundingClientRect === "function"
				? parent.getBoundingClientRect().top
				: top;
		group.forEach((item, index) => {
			const style = item.harness.style;
			style.left = "0px";
			style.right = "0px";
			style.width = "100%";
			style.insetInlineStart = "0px";
			style.insetInlineEnd = "0px";
			style.top = `${top - origin + index * slice}px`;
			style.bottom = "auto";
			style.height = `${Math.max(slice - 1, MIN)}px`;
			changed += 1;
		});
	});
	return changed;
}

export function stackMobileTimeGrid(root, width, minHeight = 22) {
	const viewport = Number(width);
	if (!root || !Number.isFinite(viewport) || viewport >= 768) return 0;
	if (typeof root.querySelectorAll !== "function") return 0;
	let changed = 0;
	root.querySelectorAll(".fc-timegrid-col-events").forEach((col) => {
		const harnesses = Array.from(col.querySelectorAll(".fc-timegrid-event-harness"));
		changed += stackTimeGridHarnesses(harnesses, minHeight);
	});
	return changed;
}

/**
 * Ferme la carte au survol Dokos (frappe.ui.hover_card, classe `.es-hover-card`,
 * instance sur `$(.fc-event).data("es-hover-card")`) et retire le panneau.
 * `jquery` est injectable pour les tests ; sinon le `$` global.
 */
export function dismissCalendarHoverCards(root, jquery) {
	if (!root || typeof root.querySelectorAll !== "function") return 0;
	const $fn = jquery || (typeof $ === "function" ? $ : null);
	let closed = 0;
	if ($fn) {
		root.querySelectorAll(".fc-event").forEach((el) => {
			let inst = null;
			try {
				inst = $fn(el).data("es-hover-card");
			} catch (_e) {
				inst = null;
			}
			if (inst && typeof inst.close === "function") {
				try {
					inst.close();
					closed += 1;
				} catch (_e) {
					/* déjà fermée */
				}
			}
		});
	}
	root.querySelectorAll(".es-hover-card, .calendar-hover-card").forEach((el) => {
		if (typeof el.remove === "function") {
			try {
				el.remove();
				closed += 1;
			} catch (_e) {
				/* nœud déjà retiré */
			}
		}
	});
	return closed;
}

export function dismissEventPopovers(root) {
	if (!root || typeof root.querySelectorAll !== "function") return 0;
	let nodes = [];
	try {
		nodes = Array.from(root.querySelectorAll(".evp, .evp-section"));
	} catch (_e) {
		return 0;
	}
	const seen = new Set();
	nodes.forEach((el) => {
		if (!el || seen.has(el)) return;
		seen.add(el);
		const host = typeof el.closest === "function" ? el.closest(".evp") : null;
		const pop = (host && host._evpPopover) || el._evpPopover;
		if (pop && typeof pop.destroy === "function") {
			try {
				pop.destroy();
			} catch (_e) {
				/* déjà détruit */
			}
		} else if (pop && typeof pop.close === "function") {
			try {
				pop.close();
			} catch (_e) {
				/* déjà fermé */
			}
		}
		if (typeof el.remove === "function") {
			try {
				el.remove();
			} catch (_e) {
				/* nœud déjà retiré */
			}
		}
	});
	return seen.size;
}

export function eventPopupSections(doc, translate) {
	const __t = typeof translate === "function" ? translate : (text) => text;
	if (!doc || typeof doc !== "object") return [];
	const cards = [];
	if (doc.custom_fiche_de_travail) {
		cards.push({
			doctype: "Fiche de travail",
			docname: doc.custom_fiche_de_travail,
			title: String(doc.custom_fiche_de_travail),
			header_label: __t("Fiche de travail"),
		});
	}
	if (doc.custom_visite_technique) {
		cards.push({
			doctype: "Visite Technique",
			docname: doc.custom_visite_technique,
			title: String(doc.custom_visite_technique),
			header_label: __t("Visite technique"),
		});
	}
	if (!cards.length) return [];
	return [{ label: __t("Interventions"), cards }];
}

export const EVENT_CALENDAR_PAGE_CLASS = "vt-event-calendar-page";
export const CALENDAR_MOBILE_MAX_PX = 768;
export const DESKTOP_CALENDAR_HEIGHT = "calc(100svh - 130px)";

export function isEventCalendarRoute(route) {
	if (!Array.isArray(route) || route.length < 3) return false;
	return (
		String(route[0]).toLowerCase() === "list" &&
		String(route[1]).toLowerCase() === "event" &&
		String(route[2]).toLowerCase() === "calendar"
	);
}

export function isMobileCalendarViewport(width) {
	const w = Number(width);
	if (!Number.isFinite(w)) return false;
	return w < CALENDAR_MOBILE_MAX_PX;
}

/**
 * FullCalendar height that does not trap page scroll on phone.
 * Desktop keeps a viewport-filling week grid; mobile lets the document scroll.
 */
export function calendarLayoutOptions(width) {
	if (isMobileCalendarViewport(width)) {
		return { height: "auto", expandRows: false };
	}
	return { height: DESKTOP_CALENDAR_HEIGHT, expandRows: true };
}

export function applyEventCalendarPageClass(doc, on) {
	if (!doc || !doc.body || !doc.body.classList) return false;
	doc.body.classList.toggle(EVENT_CALENDAR_PAGE_CLASS, Boolean(on));
	return doc.body.classList.contains(EVENT_CALENDAR_PAGE_CLASS);
}

function asNodeList(root, selector) {
	if (!root) return [];
	if (typeof root.querySelectorAll === "function") {
		try {
			return Array.from(root.querySelectorAll(selector));
		} catch (_e) {
			return [];
		}
	}
	return [];
}

/**
 * Close Frappe's ListView sidebar (Assigned / Tags / Saved Filters), not the
 * V&T workspace sidebar. On mobile that list pane is an overlay that sets
 * `html { overflow-y: hidden }` and leaves only the FullCalendar scroller.
 */
export function hideEventCalendarListSidebar(root) {
	if (!root) return { hidden: 0, overflowRestored: false };

	const sections = asNodeList(root, ".layout-side-section");
	sections.forEach((el) => {
		if (el.classList) el.classList.remove("opened");
		const overlay = el.querySelector && el.querySelector(".overlay-sidebar");
		if (overlay && overlay.classList) overlay.classList.remove("opened");
		const closer = el.querySelector && el.querySelector(".close-sidebar");
		if (closer && closer.remove) closer.remove();
	});

	const wrappers = asNodeList(root, ".page-container, .page-wrapper, .layout-main");
	wrappers.forEach((el) => {
		if (el.classList) el.classList.add("no-list-sidebar");
	});

	// Overlay just closed: force-unlock even if a stale selector remains.
	const { restored } = restoreDeskPageScroll(root, { force: true });
	return { hidden: sections.length, overflowRestored: restored };
}

export function attachCalendarEmployeeHelpers(target) {
	const root = target || (typeof frappe !== "undefined" ? (frappe.vt = frappe.vt || {}) : {});
	const dest = (root.calendar_employees = root.calendar_employees || {});
	dest.serializeCalendarDate = serializeCalendarDate;
	dest.sanitizeCalendarFilters = sanitizeCalendarFilters;
	dest.eventEmployee = eventEmployee;
	dest.eventEmployees = eventEmployees;
	dest.eventIsVisible = eventIsVisible;
	dest.eventPopupSections = eventPopupSections;
	dest.employeeFromInstanceId = employeeFromInstanceId;
	dest.employeesFromEvents = employeesFromEvents;
	dest.mergeEmployeeRows = mergeEmployeeRows;
	dest.asEmployeeRows = asEmployeeRows;
	dest.stampPreparedEvent = stampPreparedEvent;
	dest.collectCalendarEvents = collectCalendarEvents;
	dest.isEventCalendarRoute = isEventCalendarRoute;
	dest.isMobileCalendarViewport = isMobileCalendarViewport;
	dest.calendarLayoutOptions = calendarLayoutOptions;
	dest.applyEventCalendarPageClass = applyEventCalendarPageClass;
	dest.hideEventCalendarListSidebar = hideEventCalendarListSidebar;
	dest.planCalendarEmployeeFetch = planCalendarEmployeeFetch;
	dest.beginCalendarEmployeeFetch = beginCalendarEmployeeFetch;
	dest.finishCalendarEmployeeFetch = finishCalendarEmployeeFetch;
	dest.stackTimeGridHarnesses = stackTimeGridHarnesses;
	dest.stackMobileTimeGrid = stackMobileTimeGrid;
	dest.dismissCalendarHoverCards = dismissCalendarHoverCards;
	dest.dismissEventPopovers = dismissEventPopovers;
	dest.EVENT_CALENDAR_PAGE_CLASS = EVENT_CALENDAR_PAGE_CLASS;
	return dest;
}
