// Drawer latéral du calendrier Event (comportement d'avant le popover Dokos).
// Le clic n'est pas capturé ici : event_calendar.js remplace eventClick et
// neutralise EventPopupManager.addEventPopup avant le rendu. Un seul handler,
// y compris au toucher, sans course avec le popover.

import { createApp, reactive } from "vue";
import EventDrawer from "./planning/EventDrawer.vue";
import { dismissCalendarHoverCards, dismissEventPopovers } from "./event_calendar_employees.js";
import { attachVtEventNameHelpers, eventDocName } from "./event_doc_name.js";

frappe.provide("frappe.vt");
attachVtEventNameHelpers(frappe.vt);

const store = reactive({ eventId: null, title: "", nonce: 0, closeNonce: 0 });

function dismissFloatingCards() {
	if (typeof document === "undefined") return;
	dismissEventPopovers(document);
	dismissCalendarHoverCards(document);
}

function openDrawer(name, title) {
	dismissFloatingCards();
	store.eventId = eventDocName(name);
	store.title = title || "";
	store.nonce += 1;
}

function closeDrawer() {
	store.closeNonce += 1;
	dismissFloatingCards();
}

function mountDrawer() {
	if (typeof document === "undefined" || document.getElementById("vt-event-drawer-root")) return;
	const root = document.createElement("div");
	root.id = "vt-event-drawer-root";
	document.body.appendChild(root);
	const app = createApp(EventDrawer, { store });
	if (typeof window.SetVueGlobals === "function") window.SetVueGlobals(app);
	app.mount(root);
}

function patchSetRoute() {
	if (!frappe.set_route || frappe.set_route.__vt_event_name_patched) return;
	const orig = frappe.set_route;
	frappe.set_route = function (...args) {
		let route = args;
		if (args.length === 1 && Array.isArray(args[0])) {
			route = args[0];
		}
		if (route[0] === "Form" && route[1] === "Event" && route[2]) {
			const clean = eventDocName(route[2]);
			if (clean && clean !== route[2]) {
				if (args.length === 1 && Array.isArray(args[0])) {
					args[0] = [route[0], route[1], clean].concat(route.slice(3));
				} else {
					args[2] = clean;
				}
			}
		}
		const result = orig.apply(this, args);
		closeDrawer();
		return result;
	};
	frappe.set_route.__vt_event_name_patched = true;
}

function bootPopup() {
	mountDrawer();
	patchSetRoute();
	if (frappe.router && typeof frappe.router.on === "function" && !bootPopup.routed) {
		bootPopup.routed = true;
		frappe.router.on("change", () => closeDrawer());
	}
}

frappe.vt.open_event_drawer = openDrawer;
frappe.vt.close_event_drawer = closeDrawer;

if (frappe.after_ajax) {
	frappe.after_ajax(bootPopup);
} else {
	bootPopup();
}
