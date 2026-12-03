// Envoie l'accueil Event (fil d'Ariane « Événement », /app/event) et l'ancienne
// vue calendrier vers Planning. La liste explicite reste. Le routeur d'origine
// est toujours appelé : un return anticipé vidait la page et la laissait blanche.

import {
	armLegacyCalendar,
	consumeLegacyBypass,
	isCalendarHref,
	isEventHomeHref,
	planDeskNavigation,
	planningHref,
	readLegacyBypass,
} from "./planning/redirect.js";

const state = { allowLegacy: false, redirecting: false };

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

function eventDefaultView() {
	try {
		const list = frappe.get_user_settings && frappe.get_user_settings("Event", "List");
		if (list && list.last_view) return list.last_view;
	} catch (_e) {
		/* réglages indisponibles */
	}
	try {
		const meta = frappe.get_meta && frappe.get_meta("Event");
		if (meta && meta.default_view) return meta.default_view;
	} catch (_e) {
		/* meta pas encore chargée */
	}
	return "";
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

function decisionFor(spec) {
	const here = locationOf();
	const search = spec.search != null ? spec.search : here.search;
	const decided = planDeskNavigation({
		...spec,
		defaultView: spec.defaultView != null ? spec.defaultView : eventDefaultView(),
		legacy: false,
	});
	if (decided !== "planning") return decided;
	const legacy = spec.legacy != null ? spec.legacy : legacyActive(search);
	return legacy ? "stay" : "planning";
}

function goToPlanning() {
	if (state.redirecting || !frappe.set_route) return;
	state.redirecting = true;
	try {
		if (frappe.route_flags) frappe.route_flags.replace_route = true;
		frappe.set_route("planning");
	} finally {
		state.redirecting = false;
	}
}

function rewriteCalendarAnchors(root) {
	if (!root || typeof root.querySelectorAll !== "function") return;
	const href = planningHref(locationOf().pathname);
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
			if (state.redirecting) return original.apply(this, args);
			const href = args.length === 1 && typeof args[0] === "string" ? args[0] : "";
			const route = href ? null : args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
			if (decisionFor(href ? { href } : { route }) !== "planning") {
				return original.apply(this, args);
			}
			state.redirecting = true;
			try {
				if (frappe.route_flags) frappe.route_flags.replace_route = true;
				return original.call(this, "planning");
			} finally {
				state.redirecting = false;
			}
		};
		wrapped.__vt_planning_redirect = true;
		frappe.set_route = wrapped;
	}

	if (frappe.router && typeof frappe.router.route === "function" && !frappe.router.__vt_planning_redirect) {
		const originalRoute = frappe.router.route;
		frappe.router.route = function () {
			if (!state.redirecting) {
				const here = locationOf();
				if (here.pathname && /\/planning\/?$/.test(here.pathname)) state.allowLegacy = false;
				// Réécrit l'adresse, puis laisse le routeur d'origine peindre.
				// decisionFor ne consomme le bypass legacy que si on redirigerait.
				if (decisionFor({ pathname: here.pathname, search: here.search }) === "planning") {
					const target = planningHref(here.pathname);
					if (target && target !== here.pathname) {
						try {
							history.replaceState(history.state, "", target);
						} catch (_e) {
							goToPlanning();
						}
					}
				}
			}
			return originalRoute.apply(this, arguments);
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
			if (decisionFor({ href }) !== "planning") return;
			ev.preventDefault();
			ev.stopPropagation();
			if (frappe.set_route) frappe.set_route("planning");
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
			if (state.redirecting) return;
			const here = locationOf();
			const route = frappe.get_route ? frappe.get_route() : [];
			// Après le rendu : si Frappe a choisi le calendrier sans changer
			// l'adresse (/app/event + vue par défaut), on enchaîne sur Planning.
			if (decisionFor({ route, pathname: here.pathname, search: here.search }) === "planning") {
				goToPlanning();
			}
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
	if (decisionFor({ pathname: here.pathname, search: here.search }) === "planning") goToPlanning();
}

if (frappe.after_ajax) frappe.after_ajax(boot);
else boot();
