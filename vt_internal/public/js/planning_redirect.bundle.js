// Envoie la vue calendrier Event vers la page Planning.
// Navigation directe (/desk|/app)/event/view/calendar, query string comprise,
// et navigation interne (set_route, router.route, clic de lien).

import {
	armLegacyCalendar,
	calendarRedirectTarget,
	consumeLegacyBypass,
	isCalendarHref,
	isEventCalendarDeskRoute,
	isPlanningRoute,
	planningHref,
	readLegacyBypass,
	shouldRedirectCalendarLocation,
} from "./planning/redirect.js";

const state = { allowLegacy: false };

function allowThisNavigation() {
	if (state.allowLegacy) return true;
	let search = "";
	let store = null;
	try {
		search = window.location.search || "";
		store = window.sessionStorage;
	} catch (_e) {
		/* pas de window */
	}
	if (readLegacyBypass(store, search)) {
		consumeLegacyBypass(store);
		state.allowLegacy = true;
		return true;
	}
	return false;
}

function currentRoute() {
	if (frappe.get_route) return frappe.get_route();
	return [];
}

function redirectIfNeeded(route) {
	const parts = route || currentRoute();
	if (isPlanningRoute(parts)) {
		state.allowLegacy = false;
		return false;
	}
	if (!isEventCalendarDeskRoute(parts)) return false;
	const target = calendarRedirectTarget(parts, { legacy: allowThisNavigation() });
	if (!target || !frappe.set_route) return false;
	frappe.set_route(target);
	return true;
}

function redirectFromAddress() {
	let path = "";
	let search = "";
	try {
		path = window.location.pathname || "";
		search = window.location.search || "";
	} catch (_e) {
		return false;
	}
	if (!shouldRedirectCalendarLocation(path, search)) return false;
	if (allowThisNavigation()) return false;
	if (!frappe.set_route) return false;
	frappe.set_route("planning");
	return true;
}

function rewriteAnchors(root) {
	if (!root || typeof root.querySelectorAll !== "function") return;
	let href = "/desk/planning";
	try {
		href = planningHref(window.location.pathname);
	} catch (_e) {
		/* pathname illisible */
	}
	root.querySelectorAll("a[href]").forEach((anchor) => {
		if (!anchor || (anchor.dataset && anchor.dataset.vtLegacyCalendar)) return;
		const current = anchor.getAttribute("href") || "";
		if (!isCalendarHref(current) || current === href) return;
		anchor.setAttribute("href", href);
	});
}

function boot() {
	if (frappe.set_route && !frappe.set_route.__vt_planning_redirect) {
		const original = frappe.set_route;
		const wrapped = function (...args) {
			const route = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
			if (!isEventCalendarDeskRoute(route)) return original.apply(this, args);
			const target = calendarRedirectTarget(route, { legacy: allowThisNavigation() });
			if (target) return original.call(this, target);
			return original.apply(this, args);
		};
		wrapped.__vt_planning_redirect = true;
		frappe.set_route = wrapped;
	}

	if (
		frappe.router &&
		typeof frappe.router.route === "function" &&
		!frappe.router.__vt_planning_redirect
	) {
		const originalRoute = frappe.router.route;
		frappe.router.route = function () {
			if (redirectIfNeeded(currentRoute()) || redirectFromAddress()) return;
			return originalRoute.apply(this, arguments);
		};
		frappe.router.__vt_planning_redirect = true;
	}

	document.addEventListener(
		"click",
		(ev) => {
			const anchor = ev.target && ev.target.closest && ev.target.closest("a[href]");
			if (!anchor || (anchor.dataset && anchor.dataset.vtLegacyCalendar)) return;
			if (!isCalendarHref(anchor.getAttribute("href"))) return;
			if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button) return;
			ev.preventDefault();
			ev.stopPropagation();
			if (frappe.set_route) frappe.set_route("planning");
		},
		true
	);

	rewriteAnchors(document);
	if (typeof MutationObserver === "function") {
		let pending = false;
		const observer = new MutationObserver(() => {
			if (pending) return;
			pending = true;
			const run = () => {
				pending = false;
				rewriteAnchors(document);
			};
			if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
			else run();
		});
		observer.observe(document.documentElement, { childList: true, subtree: true });
	}

	if (frappe.router && typeof frappe.router.on === "function") {
		frappe.router.on("change", () => {
			rewriteAnchors(document);
			if (!redirectIfNeeded(currentRoute())) redirectFromAddress();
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

	if (!redirectIfNeeded(currentRoute())) redirectFromAddress();
}

if (frappe.after_ajax) frappe.after_ajax(boot);
else boot();
