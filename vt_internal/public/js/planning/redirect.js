// Redirection minimale de la vue calendrier Event vers la page Planning.
// Pur : testé sans Frappe. Le bundle ne fait qu'appeler ces fonctions.

export const LEGACY_CALENDAR_KEY = "vt-planning-legacy";

export function routeSegments(route) {
	if (Array.isArray(route)) {
		return route.map((part) => String(part == null ? "" : part).split("?")[0]).filter(Boolean);
	}
	if (typeof route === "string") {
		return route.split("?")[0].split("/").filter(Boolean);
	}
	return [];
}

export function isPlanningRoute(route) {
	return routeSegments(route).some((part) => part.toLowerCase() === "planning");
}

export function isEventCalendarDeskRoute(route) {
	const parts = routeSegments(route).map((part) => part.toLowerCase());
	const flat = `/${parts.join("/")}`;
	if (
		isCalendarHref(flat) ||
		parts.some((part) => isCalendarHref(part.startsWith("/") ? part : `/${part}`))
	) {
		return true;
	}
	const index = parts.indexOf("event");
	if (index === -1) return false;
	if (parts[index + 1] === "view" && parts[index + 2] === "calendar") return true;
	return parts[0] === "list" && parts[1] === "event" && parts[2] === "calendar";
}

export function isCalendarHref(href) {
	const text = String(href || "");
	if (!text || /vt-legacy-calendar/i.test(text)) return false;
	return /\/event\/view\/calendar(\/|$|\?|#)/i.test(text);
}

export function deskPrefix(pathname) {
	const first =
		String(pathname || "")
			.split("/")
			.filter(Boolean)[0] || "";
	if (first === "app" || first === "desk") return first;
	return "desk";
}

export function planningHref(pathname) {
	return `/${deskPrefix(pathname)}/planning`;
}

export function calendarRedirectTarget(route, { legacy = false } = {}) {
	if (legacy || isPlanningRoute(route) || !isEventCalendarDeskRoute(route)) return null;
	return "planning";
}

/**
 * Décision unique pour une URL du calendrier Event, navigation directe
 * (`/desk/event/view/calendar`, `/app/…`, query string) ou route Frappe.
 * Retourne la route Planning, ou null si on ne redirige pas.
 */
export function shouldRedirectCalendarLocation(pathname, search = "", { legacy = false } = {}) {
	if (legacy) return null;
	const path = String(pathname || "");
	const query = String(search || "");
	const href = query ? (query.charAt(0) === "?" ? `${path}${query}` : `${path}?${query}`) : path;
	if (isCalendarHref(href) || isCalendarHref(path)) return "planning";
	return null;
}

export function readLegacyBypass(storage, search) {
	const query = String(search || "");
	if (/(?:\?|&)legacy=1(?:&|$)/.test(query)) return true;
	try {
		return Boolean(storage && storage.getItem(LEGACY_CALENDAR_KEY) === "1");
	} catch (_e) {
		return false;
	}
}

export function consumeLegacyBypass(storage) {
	try {
		if (storage && storage.getItem(LEGACY_CALENDAR_KEY) === "1") {
			storage.removeItem(LEGACY_CALENDAR_KEY);
			return true;
		}
	} catch (_e) {
		/* storage indisponible */
	}
	return false;
}

export function armLegacyCalendar(storage) {
	try {
		if (storage) storage.setItem(LEGACY_CALENDAR_KEY, "1");
	} catch (_e) {
		/* navigation privée */
	}
}
