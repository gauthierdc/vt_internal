// Le popover natif Dokos (EventPopupManager) est le seul handler de clic
// sur un événement du calendrier. L'ancien drawer s'ouvrait en même temps
// et, sur mobile, empêchait d'atteindre la fiche de travail.
//
// Ce fichier nettoie un id d'instance `EV::date::employé` si une vieille
// route en contient encore un, et retire le popover (`.evp` / `.evp-section`)
// dès que la route change — sinon il reste au-dessus de la fiche.

import { dismissEventPopovers } from "./event_calendar_employees.js";
import { attachVtEventNameHelpers, eventDocName } from "./event_doc_name.js";

frappe.provide("frappe.vt");
attachVtEventNameHelpers(frappe.vt);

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
		return orig.apply(this, args);
	};
	frappe.set_route.__vt_event_name_patched = true;
}

function installPopoverDismiss() {
	if (typeof document === "undefined" || installPopoverDismiss.done) return;
	installPopoverDismiss.done = true;
	// Pas au clic (phase capture) : retirer le lien avant le routeur annule
	// la navigation. On retire le popover dès que la route part.
	if (frappe.router && typeof frappe.router.on === "function") {
		frappe.router.on("change", () => dismissEventPopovers(document));
	}
	if (!frappe.set_route || frappe.set_route.__vt_popover_dismiss) return;
	const orig = frappe.set_route;
	frappe.set_route = function (...args) {
		const result = orig.apply(this, args);
		dismissEventPopovers(document);
		return result;
	};
	frappe.set_route.__vt_popover_dismiss = true;
}

function bootPopup() {
	patchSetRoute();
	installPopoverDismiss();
}

if (frappe.after_ajax) {
	frappe.after_ajax(bootPopup);
} else {
	bootPopup();
}
