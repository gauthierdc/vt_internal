// Le popover natif Dokos (EventPopupManager) est le seul handler de clic
// sur un événement du calendrier. L'ancien drawer s'ouvrait en même temps
// et, sur mobile, empêchait d'atteindre la fiche de travail.
//
// Ce fichier ne fait plus que nettoyer un id d'instance `EV::date::employé`
// si une vieille route en contient encore un.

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

if (frappe.after_ajax) {
	frappe.after_ajax(patchSetRoute);
} else {
	patchSetRoute();
}
