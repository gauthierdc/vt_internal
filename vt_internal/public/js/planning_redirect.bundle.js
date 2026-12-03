// Envoie l'accueil Event (fil d'Ariane « Événement », /app/event) et l'ancienne
// vue calendrier vers Planning. La liste explicite reste. Le routeur d'origine
// est toujours appelé : un return anticipé vidait la page et la laissait blanche.

import {
	armLegacyCalendar,
	consumeLegacyBypass,
	isCalendarHref,
	isEventHomeHref,
	isPlanningLocation,
	planDeskNavigation,
	PLANNING_CANONICAL_PATH,
	readLegacyBypass,
	requestsExplicitList,
} from "./planning/redirect.js";

const state = { allowLegacy: false, lock: false };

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
	if (state.lock || isPlanningLocation(input.pathname || here.pathname, input.route)) return "stay";
	if (requestsExplicitList(input)) return "stay";
	const decided = planDeskNavigation(input);
	if (decided !== "planning") return decided;
	const legacy = spec.legacy != null ? spec.legacy : legacyActive(search);
	return legacy ? "stay" : "planning";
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

function releaseLock(result) {
	const release = () => {
		state.lock = false;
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
			if (isPlanningShortcut(args)) {
				if (state.lock || isPlanningLocation(here.pathname, current)) return Promise.resolve();
				goCanonical();
				return Promise.resolve();
			}
			if (state.lock || isPlanningLocation(here.pathname, current)) {
				return original.apply(this, args);
			}
			const href = args.length === 1 && typeof args[0] === "string" ? args[0] : "";
			const route = href ? null : args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
			if (decisionFor(href ? { href } : { route }) !== "planning") {
				return original.apply(this, args);
			}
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
			if (!state.lock && decisionFor({ pathname: here.pathname, search: here.search }) === "planning") {
				state.lock = true;
				try {
					history.replaceState(history.state, "", PLANNING_CANONICAL_PATH);
				} catch (_e) {
					/* history bloquée */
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
			if (decisionFor({ href, routeOptions: null }) !== "planning") return;
			ev.preventDefault();
			ev.stopPropagation();
			goCanonical();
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
	if (decisionFor({ pathname: here.pathname, search: here.search }) === "planning") goCanonical();
}

if (frappe.after_ajax) frappe.after_ajax(boot);
else boot();
