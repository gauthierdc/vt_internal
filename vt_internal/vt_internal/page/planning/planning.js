// Page Desk « Planning » (route /desk/planning ou /app/planning).
//
// Le contrôleur crée la page-cadre puis charge planning.bundle.js, sur le
// même modèle que Chantiers et le carnet de commande.

frappe.pages["planning"].on_page_load = function (wrapper) {
	frappe.ui.make_app_page({
		parent: wrapper,
		title: __("Planning"),
		single_column: true,
	});

	if (frappe.boot.developer_mode) {
		frappe.hot_update = frappe.hot_update || [];
		frappe.hot_update.push(() => mount(wrapper));
	}
};

frappe.pages["planning"].on_page_show = function (wrapper) {
	mount(wrapper);
};

function mount(wrapper) {
	const parent = $(wrapper).find(".layout-main-section").get(0);
	if (!parent) return;
	parent.replaceChildren();
	if (document.body) document.body.classList.add("vt-planning-page");
	frappe.require("planning.bundle.js").then(() => {
		frappe.ui.planning_view = new frappe.ui.PlanningView({
			wrapper: parent,
			page: wrapper.page,
		});
	});
}
