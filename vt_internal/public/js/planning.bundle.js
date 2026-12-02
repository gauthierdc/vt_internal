// Page Desk Planning (route /desk/planning ou /app/planning).
//
// FullCalendar est bundlé par cette app. Les Events viennent de
// get_planning_events. Le clic ouvre le drawer déjà monté par
// vt_event_popup (frappe.vt.open_event_drawer). Aucun popover Dokos.

import { createApp, reactive } from "vue";
import PlanningApp from "./planning/PlanningApp.vue";
import { formatFrappeDateTime, loadPlanningState, savePlanningState } from "./planning/helpers.js";
import { armLegacyCalendar } from "./planning/redirect.js";

const API = "vt_internal.vt_internal.api.planning_calendar.get_planning_events";
const MOVE = "vt_internal.vt_internal.api.planning_calendar.move_planning_event";

function currentUser() {
	return (frappe.session && frappe.session.user) || "guest";
}

function storage() {
	try {
		return window.localStorage;
	} catch (_e) {
		return null;
	}
}

class PlanningView {
	constructor({ wrapper, page }) {
		this.wrapper = wrapper && wrapper.jquery ? wrapper.get(0) : wrapper;
		this.page = page;
		const saved = loadPlanningState(storage(), currentUser());
		this.store = reactive({
			loading: false,
			error: null,
			blocks: [],
			employees: [],
			companies: [],
			canWrite: false,
			rangeStart: "",
			rangeEnd: "",
			filters: {
				company: saved.company,
				unchecked: saved.unchecked,
				statuses: saved.statuses,
				view: saved.view,
				date: saved.date,
			},
			persist: () => this.persist(),
			reload: (start, end) => this.reload(start, end),
			openEvent: (name, title) => this.openEvent(name, title),
			openLegacy: () => this.openLegacy(),
			createEvent: (opts) => this.createEvent(opts),
			moveEvent: (payload) => this.moveEvent(payload),
		});
		this.setup_actions();
		this.mount();
	}

	persist() {
		const filters = this.store.filters;
		savePlanningState(storage(), currentUser(), filters);
	}

	setup_actions() {
		if (!this.page) return;
		if (this.page.clear_fields) this.page.clear_fields();
		if (this.page.set_primary_action) {
			this.page.set_primary_action(
				__("Rafraîchir"),
				() => {
					if (this.store.rangeStart)
						this.reload(this.store.rangeStart, this.store.rangeEnd);
				},
				"refresh"
			);
		}
		if (this.page.add_menu_item) {
			this.page.add_menu_item(__("Ancien calendrier"), () => this.openLegacy());
		}
	}

	openEvent(name, title) {
		const open = frappe.vt && frappe.vt.open_event_drawer;
		if (typeof open === "function") open(name, title);
	}

	openLegacy() {
		armLegacyCalendar(window.sessionStorage);
		if (frappe.vt && typeof frappe.vt.arm_legacy_calendar === "function") {
			frappe.vt.arm_legacy_calendar();
		}
		frappe.set_route("List", "Event", "Calendar");
	}

	createEvent(opts) {
		if (typeof frappe.new_doc === "function") {
			frappe.new_doc("Event", opts);
			return;
		}
		frappe.route_options = opts;
		frappe.set_route("Form", "Event", "new");
	}

	moveEvent(payload) {
		frappe.call({
			method: MOVE,
			args: {
				name: payload.name,
				starts_on: formatFrappeDateTime(payload.start),
				ends_on: payload.end ? formatFrappeDateTime(payload.end) : undefined,
			},
			callback: (r) => {
				if (!r || r.exc) {
					if (payload.revert) payload.revert();
					return;
				}
				if (this.store.rangeStart) this.reload(this.store.rangeStart, this.store.rangeEnd);
			},
			error: () => {
				if (payload.revert) payload.revert();
			},
		});
	}

	reload(start, end) {
		const filters = this.store.filters;
		this.store.loading = true;
		this.store.error = null;
		frappe.call({
			method: API,
			args: {
				start,
				end,
				company: filters.company || undefined,
				statuses: JSON.stringify(filters.statuses || []),
			},
			callback: (r) => {
				const message = (r && r.message) || {};
				this.store.blocks = message.events || [];
				this.store.employees = message.employees || [];
				this.store.companies = message.companies || this.store.companies;
				this.store.canWrite = Boolean(message.can_write);
				this.store.loading = false;
			},
			error: () => {
				this.store.error = __("Erreur de chargement");
				this.store.loading = false;
			},
		});
	}

	mount() {
		if (typeof document !== "undefined" && document.body) {
			document.body.classList.add("vt-planning-page");
		}
		const el = document.createElement("div");
		this.wrapper.appendChild(el);
		const app = createApp(PlanningApp, { store: this.store });
		if (typeof window.SetVueGlobals === "function") window.SetVueGlobals(app);
		app.mount(el);
		this.app = app;
	}
}

frappe.provide("frappe.ui");
frappe.ui.PlanningView = PlanningView;
export default PlanningView;
