// Envoie l'accueil Event (fil d'Ariane « Événement », /app/event) et l'ancienne
// vue calendrier vers Planning. La liste explicite reste. Le routeur d'origine
// est toujours appelé : un return anticipé vidait la page et la laissait blanche.

import {
	armLegacyCalendar,
	consumeLegacyBypass,
	eventListHref,
	isCalendarHref,
	isEventHomeHref,
	isEventListPath,
	isPlanningLocation,
	planDeskNavigation,
	PLANNING_CANONICAL_PATH,
	readLegacyBypass,
} from "./planning/redirect.js";

const state = { allowLegacy: false, lock: false, listIntent: false };

function storage() {
	try {
		return window.sessionStorage;
	} catch (_e) {
		return null;
	}
}

function legacyActive(search) {
	if (state.allowLegacy) return true;
	if (readLegacyBypass(storage(), search || "")) {
		consumeLegacyBypass(storage());
		state.allowLegacy = true;
		return true;
	}
	return false;
}

function locationOf() {
	try {
		return {
			pathname: window.location.pathname || "",
			search: window.location.search || "",
		};
	} catch (_e) {
		return { pathname: "", search: "" };
	}
}

function routeOptions() {
	try {
		return frappe.route_options || null;
	} catch (_e) {
		return null;
	}
}

function decisionFor(spec) {
	const here = locationOf();
	const search = spec.search != null ? spec.search : here.search;
	const input = {
		...spec,
		search,
		routeOptions: spec.routeOptions !== undefined ? spec.routeOptions : routeOptions(),
		legacy: false,
	};
	if (state.lock || isEventListPath(input.pathname || "")) return "stay";
	const decided = planDeskNavigation(input);
	if (decided === "list") return "list";
	if (isPlanningLocation(input.pathname || here.pathname, input.route)) return "stay";
	if (decided !== "planning") return decided;
	const legacy = spec.legacy != null ? spec.legacy : legacyActive(search);
	return legacy ? "stay" : "planning";
}

function clearListOption() {
	try {
		if (frappe.route_options && String(frappe.route_options.view || "").toLowerCase() === "list") {
			delete frappe.route_options.view;
		}
	} catch (_e) {
		/* route_options indisponible */
	}
}

function isPlanningShortcut(args) {
	if (args.length === 1 && typeof args[0] === "string") {
		const path = args[0].split("?")[0].split("#")[0];
		return path === "planning" || isPlanningLocation(path.charAt(0) === "/" ? path : `/${path}`);
	}
	const route = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
	return isPlanningLocation("", route);
}

/** Une seule fois, vers l'URL canonique. Jamais set_route("planning") → /desk/planning. */
function goCanonical() {
	if (state.lock) return;
	state.lock = true;
	try {
		history.replaceState(history.state, "", PLANNING_CANONICAL_PATH);
	} catch (_e) {
		/* history bloquée */
	}
	if (frappe.router && typeof frappe.router.route === "function") frappe.router.route();
}

/** Une fois vers /…/event/view/list. Dokos ajoute le shell ; on ne recommence pas. */
function goList(pathname) {
	if (state.lock) return;
	state.lock = true;
	state.listIntent = true;
	clearListOption();
	try {
		history.replaceState(history.state, "", eventListHref(pathname || locationOf().pathname));
	} catch (_e) {
		/* history bloquée */
	}
	if (frappe.router && typeof frappe.router.route === "function") frappe.router.route();
}

function mentionsEvent(args) {
	const href = args.length === 1 && typeof args[0] === "string" ? args[0] : "";
	if (href && /\/event(\/|$|\?|#)/i.test(href)) return true;
	const route = href ? null : args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
	return routeSegmentsOf(route).some((part) => part.toLowerCase() === "event");
}

function routeSegmentsOf(route) {
	if (!route) return [];
	const parts = Array.isArray(route) ? route : [route];
	return parts.map((part) => String(part == null ? "" : part));
}

function isCalendarOrBareEvent(args) {
	const href = args.length === 1 && typeof args[0] === "string" ? args[0] : "";
	const route = href ? null : args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
	if (href && (isCalendarHref(href) || isEventHomeHref(href))) return true;
	const decided = planDeskNavigation(href ? { href, routeOptions: null } : { route, routeOptions: null });
	return decided === "planning";
}

function releaseLock(result) {
	const release = () => {
		state.lock = false;
		state.listIntent = false;
	};
	if (result && typeof result.then === "function") result.then(release, release);
	else release();
}

function rewriteCalendarAnchors(root) {
	if (!root || typeof root.querySelectorAll !== "function") return;
	const href = PLANNING_CANONICAL_PATH;
	root.querySelectorAll("a[href]").forEach((anchor) => {
		if (!anchor || (anchor.dataset && anchor.dataset.vtLegacyCalendar)) return;
		const current = anchor.getAttribute("href") || "";
		// /app/event (fil d'Ariane) et le calendrier pointent vers Planning.
		// /app/event/view/list n'est pas réécrit.
		if (current === href) return;
		if (!isCalendarHref(current) && !isEventHomeHref(current)) return;
		anchor.setAttribute("href", href);
	});
}

function boot() {
	if (frappe.set_route && !frappe.set_route.__vt_planning_redirect) {
		const original = frappe.set_route;
		const wrapped = function (...args) {
			const here = locationOf();
			const current = frappe.get_route ? frappe.get_route() : [];
			// set_route("planning") est l'alias /desk/planning. Dokos le réécrit
			// vers le module et, si on le rappelle, la navigation reboucle.
			if (state.listIntent && (isCalendarOrBareEvent(args) || mentionsEvent(args))) {
				return Promise.resolve();
			}
			if (isPlanningShortcut(args)) {
				if (state.lock || state.listIntent || isPlanningLocation(here.pathname, current)) {
					return Promise.resolve();
				}
				goCanonical();
				return Promise.resolve();
			}
			if (state.lock || isPlanningLocation(here.pathname, current)) {
				return original.apply(this, args);
			}
			const href = args.length === 1 && typeof args[0] === "string" ? args[0] : "";
			const route = href ? null : args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
			const decision = decisionFor(href ? { href } : { route });
			if (decision === "list") {
				goList(href || here.pathname);
				return Promise.resolve();
			}
			if (decision !== "planning") return original.apply(this, args);
			goCanonical();
			return Promise.resolve();
		};
		wrapped.__vt_planning_redirect = true;
		frappe.set_route = wrapped;
	}

	if (frappe.router && typeof frappe.router.route === "function" && !frappe.router.__vt_planning_redirect) {
		const originalRoute = frappe.router.route;
		frappe.router.route = function () {
			const here = locationOf();
			if (isPlanningLocation(here.pathname)) state.allowLegacy = false;
			if (!state.lock) {
				const decision = decisionFor({ pathname: here.pathname, search: here.search });
				if (decision === "list" || decision === "planning") {
					state.lock = true;
					state.listIntent = decision === "list";
					if (decision === "list") clearListOption();
					try {
						history.replaceState(
							history.state,
							"",
							decision === "list" ? eventListHref(here.pathname) : PLANNING_CANONICAL_PATH
						);
					} catch (_e) {
						/* history bloquée */
					}
				}
			}
			const result = originalRoute.apply(this, arguments);
			releaseLock(result);
			return result;
		};
		frappe.router.__vt_planning_redirect = true;
	}

	document.addEventListener(
		"click",
		(ev) => {
			const anchor = ev.target && ev.target.closest && ev.target.closest("a[href]");
			if (!anchor || (anchor.dataset && anchor.dataset.vtLegacyCalendar)) return;
			if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button) return;
			const href = anchor.getAttribute("href") || "";
			if (!href || href.charAt(0) === "#") return;
			const decision = decisionFor({ href, routeOptions: null });
			if (decision !== "planning" && decision !== "list") return;
			ev.preventDefault();
			ev.stopPropagation();
			if (decision === "list") goList(href);
			else goCanonical();
		},
		true
	);

	rewriteCalendarAnchors(document);
	if (typeof MutationObserver === "function") {
		let pending = false;
		const observer = new MutationObserver(() => {
			if (pending) return;
			pending = true;
			const run = () => {
				pending = false;
				rewriteCalendarAnchors(document);
			};
			if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
			else run();
		});
		observer.observe(document.documentElement, { childList: true, subtree: true });
	}

	if (frappe.router && typeof frappe.router.on === "function") {
		frappe.router.on("change", () => {
			rewriteCalendarAnchors(document);
		});
	}

	frappe.provide("frappe.vt");
	frappe.vt.arm_legacy_calendar = () => {
		state.allowLegacy = true;
		try {
			armLegacyCalendar(window.sessionStorage);
		} catch (_e) {
			/* sessionStorage absent */
		}
	};

	const here = locationOf();
	const bootDecision = decisionFor({ pathname: here.pathname, search: here.search });
	if (bootDecision === "list") goList(here.pathname);
	else if (bootDecision === "planning") goCanonical();
}

if (frappe.after_ajax) frappe.after_ajax(boot);
else boot();
