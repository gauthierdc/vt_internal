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

/** Page Planning du module VT internal. Pas /desk/planning : Dokos réécrit cet alias et reboucle. */
export const PLANNING_CANONICAL_PATH = "/desk/vt-internal/planning";

export function planningHref(_pathname) {
	return PLANNING_CANONICAL_PATH;
}

export function calendarRedirectTarget(route, { legacy = false } = {}) {
	if (legacy || isPlanningRoute(route) || !isEventCalendarDeskRoute(route)) return null;
	return "planning";
}

export function isPlanningPath(pathname) {
	const parts = routeSegments(pathname).map((part) => part.toLowerCase());
	const last = parts[parts.length - 1] || "";
	return last === "planning";
}

function splitHref(href) {
	const raw = String(href || "");
	const noHash = raw.split("#")[0];
	const q = noHash.indexOf("?");
	if (q === -1) return { pathname: noHash, search: "" };
	return { pathname: noHash.slice(0, q), search: noHash.slice(q) };
}

function queryView(search) {
	const text = String(search || "");
	const q = text.charAt(0) === "?" ? text.slice(1) : text;
	if (!q) return "";
	try {
		return new URLSearchParams(q).get("view") || "";
	} catch (_e) {
		return "";
	}
}

function kindFromEventTail(tail) {
	if (!tail || !tail.length || tail[0] !== "event") return "other";
	if (tail.length === 1) return "bare";
	if (tail[1] !== "view") return "other";
	const view = tail[2] || "";
	if (view === "calendar") return "calendar";
	if (view === "list") return "list";
	if (!view) return "bare";
	return "other";
}

function kindFromStandardRoute(parts) {
	if (!parts.length) return null;
	if (parts[0] === "calendar" && parts[1] === "event") return "calendar";
	if (parts[0] === "list" && parts[1] === "event") {
		const view = parts[2] || "";
		if (!view) return "bare";
		if (view === "calendar") return "calendar";
		if (view === "list") return "list";
		return "other";
	}
	if (parts[0] === "form" && parts[1] === "event") return "other";
	return null;
}

function eventTail(parts) {
	const all = parts.map((part) => String(part || "").toLowerCase());
	const eventAt = all.lastIndexOf("event");
	if (eventAt === -1) return [];
	return all.slice(eventAt);
}

/**
 * "calendar" : vue calendrier explicite.
 * "list" : vue liste explicite.
 * "bare" : /app/event sans vue (Frappe choisit la vue par défaut / dernière vue).
 * "other" : fiche, rapport, etc.
 */
export function eventViewKind({ route, pathname = "", search = "" } = {}) {
	const fromPath = kindFromEventTail(eventTail(routeSegments(pathname)));
	if (fromPath === "list" || fromPath === "calendar") return fromPath;
	const parts = routeSegments(route).map((part) => part.toLowerCase());
	const standard = kindFromStandardRoute(parts);
	if (standard === "list" || standard === "calendar") return standard;
	const asked = queryView(search).toLowerCase();
	if (asked === "list") return "list";
	if (asked === "calendar") return "calendar";
	if (fromPath === "bare" || standard === "bare") return "bare";
	return kindFromEventTail(eventTail(parts)) || "other";
}

/** Dernier segment « planning », sous /app, /desk ou /desk/<module>. Pas planning-chantiers. */
export function isPlanningLocation(pathname, route) {
	const pathParts = routeSegments(pathname).map((part) => part.toLowerCase());
	if (pathParts.length) {
		return pathParts[pathParts.length - 1] === "planning" && !pathParts.includes("event");
	}
	const parts = routeSegments(route).map((part) => part.toLowerCase());
	if (!parts.length || parts[parts.length - 1] !== "planning") return false;
	if (parts.includes("event") || parts[0] === "form" || parts[0] === "list") return false;
	return true;
}

export function isEventListPath(pathname) {
	return eventViewKind({ pathname }) === "list";
}

/**
 * /desk/v-and-t/event/view/list en gardant le shell déjà présent.
 * /app/event devient /desk/event/view/list : Dokos ajoute le shell sans second set_route.
 */
export function eventListHref(pathname) {
	let parts = routeSegments(pathname);
	if (!parts.length) parts = ["desk", "event"];
	if (parts[0].toLowerCase() === "app") parts = ["desk", ...parts.slice(1)];
	const eventAt = parts.map((part) => part.toLowerCase()).lastIndexOf("event");
	const head = eventAt === -1 ? ["desk", "event"] : parts.slice(0, eventAt + 1);
	return `/${head.join("/")}/view/list`;
}

/** Liste demandée dans l'adresse ou dans frappe.route_options (Dokos avale la query). */
export function requestsExplicitList({ pathname = "", search = "", route, routeOptions } = {}) {
	if (queryView(search).toLowerCase() === "list") return true;
	if (routeOptions && String(routeOptions.view || "").toLowerCase() === "list") return true;
	const pathKind = eventViewKind({ pathname, search: "" });
	if (pathKind === "list") return true;
	// /app/event nu + route List résolue par Frappe : c'est le fil d'Ariane, pas un choix de liste.
	if (pathKind === "bare" || pathKind === "calendar") return false;
	if (routeSegments(pathname).length) return false;
	return eventViewKind({ route }) === "list";
}

/**
 * "planning" si on doit ouvrir la page Planning, "stay" sinon.
 * L'accueil Event (/desk/event, fil d'Ariane) part vers Planning.
 * ?view=list et List/Event/List ouvrent la liste (une fois). /event/view/list n'est jamais redirigé.
 * Un calendrier atteint sans demande de liste (repli dernière vue) part vers Planning.
 * Une URL qui est déjà Planning (/desk/planning, /desk/vt-internal/planning, /app/planning)
 * non plus : sinon set_route("planning") reboucle.
 */
export function planDeskNavigation({
	route,
	pathname = "",
	search = "",
	href,
	routeOptions,
	legacy = false,
} = {}) {
	if (legacy) return "stay";
	let path = pathname;
	let query = search;
	if (href) {
		const split = splitHref(href);
		path = split.pathname;
		query = split.search;
	}
	if (isEventListPath(path)) return "stay";
	if (requestsExplicitList({ pathname: path, search: query, route: href ? null : route, routeOptions })) {
		return "list";
	}
	if (isPlanningLocation(path, href ? null : route)) return "stay";
	// L'adresse demandée gagne sur une route Frappe encore en mémoire :
	// au milieu d'un set_route, get_route() montre encore la page précédente.
	const hasPath = routeSegments(path).length > 0;
	if (hasPath) {
		if (isPlanningPath(path)) return "stay";
		const pathKind = eventViewKind({ pathname: path, search: query });
		// Une adresse explicite (liste ou calendrier) gagne sur la route en mémoire.
		if (pathKind === "list" || pathKind === "calendar" || pathKind === "bare") {
			return decisionFromKind(pathKind);
		}
		return "stay";
	}
	if (isPlanningRoute(route)) return "stay";
	return decisionFromKind(eventViewKind({ route, search: query }));
}

function decisionFromKind(kind) {
	if (kind === "list") return "stay";
	// Accueil Event : le fil d'Ariane du formulaire pointe sur /app/event,
	// puis Frappe applique la dernière vue. Planning remplace cet accueil.
	if (kind === "calendar" || kind === "bare") return "planning";
	return "stay";
}

/** Lien d'accueil Event (/app/event), pas une vue liste ou calendrier explicite. */
export function isEventHomeHref(href) {
	const split = splitHref(href);
	return eventViewKind({ pathname: split.pathname, search: split.search }) === "bare";
}

/**
 * Intercepte router.route sans jamais sauter le rendu.
 * Frappe vide le corps de la page au début de la navigation : un return
 * avant le routeur d'origine laissait l'écran blanc.
 * Retourne l'adresse à peindre. `originalRoute` est toujours appelé.
 */
export function applyRouterHook(location, originalRoute) {
	const next = {
		pathname: location.pathname || "",
		search: location.search || "",
		route: location.route,
		routeOptions: location.routeOptions,
		defaultView: location.defaultView || "",
		legacy: Boolean(location.legacy),
		lock: Boolean(location.lock),
	};
	const decision = next.lock ? "stay" : planDeskNavigation(next);
	if (decision === "planning" || decision === "list") {
		next.pathname = decision === "list" ? eventListHref(next.pathname) : PLANNING_CANONICAL_PATH;
		next.search = "";
		next.routeOptions = null;
		next.lock = true;
		next.replaced = true;
		next.destination = decision;
	}
	const rendered = typeof originalRoute === "function" ? originalRoute(next) : undefined;
	return { ...next, rendered };
}

/** Le routeur doit toujours peindre la page. On ne fait que changer la destination. */
export function dispatchDeskRoute(ctx, render) {
	const decision = planDeskNavigation(ctx);
	const next = {
		pathname: ctx.pathname || "",
		search: ctx.search || "",
		route: ctx.route || [],
		defaultView: ctx.defaultView || "",
	};
	if (decision === "planning" || decision === "list") {
		next.pathname = decision === "list" ? eventListHref(next.pathname) : PLANNING_CANONICAL_PATH;
		next.search = "";
		next.route = decision === "list" ? ["List", "Event", "List"] : ["vt-internal", "planning"];
	}
	if (typeof render === "function") render(next);
	return next;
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
	if (queryView(query).toLowerCase() === "list") return null;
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
