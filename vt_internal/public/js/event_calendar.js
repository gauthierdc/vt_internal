// Vue jour sur mobile, semaine sur desktop par défaut (respecte la préférence si déjà choisie)
if (!localStorage.getItem("cal_initialView")) {
	const isMobile = window.innerWidth < 768;
	localStorage.setItem("cal_initialView", isMobile ? "timeGridDay" : "timeGridWeek");
}

// Cartes du popover Dokos (EventPopupManager). Un seul handler de clic :
// ce popover, pas un second drawer. La fiche / la VT s'ouvrent depuis ici.
function eventPopupSections(doc) {
	const helpers = (frappe.vt && frappe.vt.calendar_employees) || {};
	const translate = typeof __ === "function" ? __ : (text) => text;
	if (typeof helpers.eventPopupSections === "function") {
		return helpers.eventPopupSections(doc, translate);
	}
	if (!doc) return [];
	const cards = [];
	if (doc.custom_fiche_de_travail) {
		cards.push({
			doctype: "Fiche de travail",
			docname: doc.custom_fiche_de_travail,
			title: doc.custom_fiche_de_travail,
			header_label: translate("Fiche de travail"),
		});
	}
	if (doc.custom_visite_technique) {
		cards.push({
			doctype: "Visite Technique",
			docname: doc.custom_visite_technique,
			title: doc.custom_visite_technique,
			header_label: translate("Visite technique"),
		});
	}
	return cards.length ? [{ label: translate("Interventions"), cards }] : [];
}

frappe.views.calendar["Event"] = {
	field_map: {
		start: "starts_on",
		end: "ends_on",
		// `name` = document Event. Un bloc par Event : l'id FullCalendar reste ce name,
		// pour que le popover Dokos charge le bon document.
		id: "name",
		allDay: "all_day",
		title: "subject",
		status: "event_type",
		color: "color",
		rrule: "rrule",
		secondary_status: "status",
		custom_employé: "custom_employé",
	},
	get_event_popup_sections: eventPopupSections,
	secondary_status_color: {
		Public: "white",
		Private: "white",
	},
	get_events_method: "vt_internal.vt_internal.overrides.event.get_events",
	options: Object.assign(
		{
			weekends: false,
			eventClassNames: function (arg) {
				const api = frappe.vt_cal_employees;
				if (!api || !api.is_visible) return [];
				const emps = api.event_employees ? api.event_employees(arg.event) : [];
				const names = emps.length
					? emps
					: [api.event_employee ? api.event_employee(arg.event) : ""];
				const visible = names.some((name) => api.is_visible(name || ""));
				return visible ? [] : ["vt-cal-hidden"];
			},
		},
		frappe.vt && frappe.vt.calendar_employees && frappe.vt.calendar_employees.calendarLayoutOptions
			? frappe.vt.calendar_employees.calendarLayoutOptions(window.innerWidth)
			: window.innerWidth < 768
				? { height: "auto", expandRows: false }
				: { height: "calc(100svh - 130px)", expandRows: true }
	),
};

// ---------------------------------------------------------------------------
// Filtre « Employés » : dropdown compact dans la barre de filtres (plus de
// sidebar). Les Events restent chargés ; on masque les blocs côté client.
// ---------------------------------------------------------------------------
frappe.provide("frappe.vt_cal_employees");
frappe.provide("frappe.vt");

(function () {
	const NONE = "__none__";
	const METHOD = "vt_internal.vt_internal.api.event_calendar.get_calendar_employees";

	const state = {
		cal: null,
		employees: [],
		userUnchecked: new Set(),
		rangeKey: "",
		applying: false,
		menuOpen: false,
		employeeFetch: { fetchedKey: "", inflightKey: "", queuedKey: "", timer: null },
	};

	function helpers() {
		return frappe.vt || {};
	}

	function empHelpers() {
		return helpers().calendar_employees || {};
	}

	function isEventCalendarRoute(route) {
		if (empHelpers().isEventCalendarRoute) return empHelpers().isEventCalendarRoute(route);
		if (!Array.isArray(route) || route.length < 3) return false;
		return route[0] === "List" && route[1] === "Event" && route[2] === "Calendar";
	}

	function calendarLayoutOptions(width) {
		if (empHelpers().calendarLayoutOptions) return empHelpers().calendarLayoutOptions(width);
		return width < 768
			? { height: "auto", expandRows: false }
			: { height: "calc(100svh - 130px)", expandRows: true };
	}

	function applyCalendarChrome(on) {
		const doc = document;
		if (empHelpers().applyEventCalendarPageClass) {
			empHelpers().applyEventCalendarPageClass(doc, on);
		} else if (doc.body && doc.body.classList) {
			doc.body.classList.toggle("vt-event-calendar-page", Boolean(on));
		}
		if (!on) return;
		if (empHelpers().hideEventCalendarListSidebar) {
			empHelpers().hideEventCalendarListSidebar(doc);
		}
		const page = cur_list && cur_list.page;
		if (page) {
			page.disable_sidebar_toggle = true;
			if (typeof page.close_sidebar === "function") {
				try {
					page.close_sidebar();
				} catch (_e) {
					/* overlay déjà fermé */
				}
			}
			if (page.sidebar && typeof page.sidebar.hide === "function") {
				page.sidebar.hide();
			}
			if (page.wrapper && page.wrapper.addClass) {
				page.wrapper.addClass("no-list-sidebar");
			}
		}
	}

	function applyCalendarHeight(cal) {
		const fc = cal && cal.fullCalendar;
		if (!fc || typeof fc.setOption !== "function") return;
		const opts = calendarLayoutOptions(window.innerWidth);
		fc.setOption("height", opts.height);
		fc.setOption("expandRows", opts.expandRows);
	}

	function eventDocName(ev) {
		if (helpers().event_doc_name) return helpers().event_doc_name(ev);
		if (!ev) return "";
		if (ev.event && ev.event !== ev) return eventDocName(ev.event);
		const xp = ev.extendedProps || {};
		if (xp.name) return String(xp.name).split("::")[0];
		if (typeof ev.name === "string" && ev.name && ev.name.indexOf("::") === -1) {
			return ev.name;
		}
		if (typeof ev.id === "string" && ev.id) return ev.id.split("::")[0];
		return "";
	}

	function eventFormHref(name) {
		if (helpers().event_form_href) return helpers().event_form_href(name);
		const doc = eventDocName(name);
		if (!doc) return "";
		const first = (window.location.pathname || "/app").split("/").filter(Boolean)[0] || "app";
		const root = first === "desk" ? "desk" : "app";
		return `/${root}/event/${encodeURIComponent(doc)}`;
	}

	function rewriteUpdateArgs(result, ev) {
		if (helpers().rewrite_update_args) return helpers().rewrite_update_args(result, ev);
		const name = eventDocName(ev);
		if (!name || !result) return result;
		if (result.args) result.args.name = name;
		else if (Object.prototype.hasOwnProperty.call(result, "name") || result.name !== undefined) {
			result.name = name;
		}
		return result;
	}

	function empKey(name) {
		return name || NONE;
	}

	function eventEmployee(ev) {
		if (empHelpers().eventEmployee) return empHelpers().eventEmployee(ev);
		if (!ev) return "";
		if (ev.event && ev.event !== ev) return eventEmployee(ev.event);
		const bags = [ev, ev.extendedProps, ev.extendedProps && ev.extendedProps.extendedProps];
		if (ev._def && ev._def.extendedProps) bags.push(ev._def.extendedProps);
		for (const bag of bags) {
			if (!bag) continue;
			const val = bag.custom_employé || bag.custom_employe || bag.custom_employee;
			if (val) return String(val).trim();
		}
		const instanceId =
			ev.calendar_instance_id ||
			(ev.extendedProps && ev.extendedProps.calendar_instance_id) ||
			ev.id;
		if (typeof instanceId === "string" && instanceId.indexOf("::") !== -1) {
			const parts = instanceId.split("::");
			if (parts.length >= 3) {
				const emp = parts.slice(2).join("::").trim();
				if (emp && emp !== "_") return emp;
			}
		}
		return "";
	}

	function eventEmployees(ev) {
		if (empHelpers().eventEmployees) return empHelpers().eventEmployees(ev);
		if (!ev) return [];
		if (ev.event && ev.event !== ev) return eventEmployees(ev.event);
		const bags = [ev, ev.extendedProps, ev.extendedProps && ev.extendedProps.extendedProps];
		if (ev._def && ev._def.extendedProps) bags.push(ev._def.extendedProps);
		for (const bag of bags) {
			if (!bag || !Array.isArray(bag.vt_employees)) continue;
			const ids = [];
			bag.vt_employees.forEach((value) => {
				const text = String(value || "").trim();
				if (text && ids.indexOf(text) === -1) ids.push(text);
			});
			return ids;
		}
		const one = eventEmployee(ev);
		return one ? [one] : [];
	}

	function listVisible(emps) {
		if (!emps || !emps.length) return isVisible("");
		return emps.some((name) => isVisible(name));
	}

	function employeesOnElement(el) {
		const raw = el && el.dataset && el.dataset.vtEmployees;
		if (raw) {
			try {
				const parsed = JSON.parse(raw);
				if (Array.isArray(parsed)) {
					return parsed.map((value) => String(value || "").trim()).filter(Boolean);
				}
			} catch (_e) {
				/* dataset illisible : repli ci-dessous */
			}
		}
		const key = (el && el.dataset && el.dataset.vtEmployee) || NONE;
		if (!key || key === NONE) return [];
		return [key];
	}

	function serializeCalendarDate(value) {
		if (empHelpers().serializeCalendarDate) return empHelpers().serializeCalendarDate(value);
		if (value == null || value === "") return "";
		if (typeof value === "object" && typeof value.format === "function") {
			try {
				const formatted = value.format("YYYY-MM-DD");
				if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
			} catch (_e) {
				/* moment-like */
			}
		}
		if (typeof value === "string") {
			const iso = value.trim().replace(/^["']|["']$/g, "").match(/^(\d{4}-\d{2}-\d{2})/);
			if (iso) return iso[1];
		}
		if (value instanceof Date && !Number.isNaN(value.getTime())) {
			const y = value.getFullYear();
			const m = String(value.getMonth() + 1).padStart(2, "0");
			const day = String(value.getDate()).padStart(2, "0");
			return `${y}-${m}-${day}`;
		}
		return "";
	}

	function sanitizeCalendarFilters(raw) {
		if (empHelpers().sanitizeCalendarFilters) return empHelpers().sanitizeCalendarFilters(raw);
		if (!raw) return [];
		let value = raw;
		if (typeof value === "string") {
			try {
				value = JSON.parse(value);
			} catch (_e) {
				return [];
			}
		}
		if (!Array.isArray(value)) return [];
		return value.filter((row) => Array.isArray(row) && row.length >= 3);
	}

	function asEmployeeRows(message) {
		if (empHelpers().asEmployeeRows) return empHelpers().asEmployeeRows(message);
		return Array.isArray(message) ? message : [];
	}

	function mergeEmployeeRows(fromEvents, fromApi) {
		if (empHelpers().mergeEmployeeRows) return empHelpers().mergeEmployeeRows(fromEvents, fromApi);
		const events = Array.isArray(fromEvents) ? fromEvents : [];
		const api = Array.isArray(fromApi) ? fromApi : [];
		if (!events.length) return api;
		const apiByKey = {};
		api.forEach((row) => {
			if (row) apiByKey[row.name || NONE] = row;
		});
		return events.map((row) => {
			const extra = apiByKey[row.name || NONE];
			if (!extra) return row;
			return {
				...row,
				employee_name: extra.employee_name || row.employee_name,
				color: extra.color || row.color,
				event_count: row.event_count != null ? row.event_count : extra.event_count,
			};
		});
	}

	function collectCalendarEvents(cal, hint) {
		if (empHelpers().collectCalendarEvents) return empHelpers().collectCalendarEvents(cal, hint);
		if (Array.isArray(hint)) return hint;
		const fc = cal && cal.fullCalendar;
		if (!fc) return [];
		if (typeof fc.getEvents === "function") {
			try {
				const list = fc.getEvents();
				if (Array.isArray(list) && list.length) return list;
			} catch (_e) {
				/* wrapper FC */
			}
		}
		if (fc.calendar && typeof fc.calendar.getEvents === "function") {
			try {
				const list = fc.calendar.getEvents();
				if (Array.isArray(list) && list.length) return list;
			} catch (_e) {
				/* wrapper FC */
			}
		}
		return Array.isArray(hint) ? hint : [];
	}

	function rangeFromInfo(cal, info) {
		const view = (cal.fullCalendar && cal.fullCalendar.view) || {};
		const rawStart = info && info.start != null ? info.start : view.activeStart;
		const rawEnd = info && info.end != null ? info.end : view.activeEnd;
		const sysStart = cal.get_system_datetime && rawStart != null ? cal.get_system_datetime(rawStart) : rawStart;
		const sysEnd = cal.get_system_datetime && rawEnd != null ? cal.get_system_datetime(rawEnd) : rawEnd;
		return {
			start: serializeCalendarDate(sysStart) || serializeCalendarDate(rawStart),
			end: serializeCalendarDate(sysEnd) || serializeCalendarDate(rawEnd),
		};
	}

	function readListFilters(cal) {
		try {
			const area = cal.list_view && cal.list_view.filter_area;
			if (!area) return [];
			const raw = typeof area.get === "function" ? area.get() : [];
			return sanitizeCalendarFilters(raw);
		} catch (_e) {
			return [];
		}
	}

	function isVisible(name) {
		return !state.userUnchecked.has(empKey(name));
	}

	function safeColor(color) {
		if (typeof color === "string" && /^#[0-9A-Fa-f]{3,8}$/.test(color.trim())) {
			return color.trim();
		}
		return "#94a3b8";
	}

	function escapeHtml(text) {
		if (frappe.utils && frappe.utils.escape_html) {
			return frappe.utils.escape_html(text || "");
		}
		return $("<div>").text(text || "").html();
	}

	function $filter() {
		return $(document).find(".vt-cal-emp-filter");
	}

	function rewriteEventLinks(el, name) {
		if (!el || !name) return;
		const href = eventFormHref(name);
		if (!href) return;
		const nodes = [];
		if (el.matches && el.matches("a[href]")) nodes.push(el);
		if (el.querySelectorAll) {
			el.querySelectorAll("a[href]").forEach((a) => nodes.push(a));
		}
		nodes.forEach((a) => {
			const cur = a.getAttribute("href") || "";
			if (!cur || cur.indexOf("::") !== -1 || /%3A%3A/i.test(cur) || /\/event\//i.test(cur)) {
				a.setAttribute("href", href);
			}
		});
		if (el.dataset) {
			el.dataset.vtEventName = name;
		}
	}

	function markEventEl(info) {
		if (!info || !info.el) return;
		const emps = eventEmployees(info.event);
		info.el.dataset.vtEmployees = JSON.stringify(emps);
		info.el.dataset.vtEmployee = emps[0] ? empKey(emps[0]) : NONE;
		info.el.classList.toggle("vt-cal-hidden", !listVisible(emps));
		const name = eventDocName(info.event);
		rewriteEventLinks(info.el, name);
		requestAnimationFrame(() => rewriteEventLinks(info.el, name));
		setTimeout(() => rewriteEventLinks(info.el, name), 0);
	}

	function applyVisibility() {
		// setProp("display") est interdit ici. Avec le bundle FullCalendar du
		// 26/11/2026, chaque setProp réémet eventsSet après le tour courant
		// (le garde state.applying ne suffit pas) et fige la vue. Le masquage
		// est uniquement la classe vt-cal-hidden : eventClassNames au rendu,
		// et cette bascule DOM quand le filtre change sans re-render.
		if (state.applying) return;
		const cal = state.cal;
		if (!cal) return;
		state.applying = true;
		try {
			const $root = cal.$wrapper || (cal.list_view && cal.list_view.$result);
			if ($root && $root.length) {
				$root.find(".fc-event").each(function () {
					this.classList.toggle("vt-cal-hidden", !listVisible(employeesOnElement(this)));
				});
			}
		} finally {
			state.applying = false;
		}
	}

	function selectedLabel() {
		const rows = state.employees;
		if (!rows.length) return __("Aucun");
		const selected = rows.filter((row) => isVisible(row.name));
		if (selected.length === rows.length) return __("Tous");
		if (!selected.length) return __("Aucun");
		if (selected.length === 1) return selected[0].employee_name || selected[0].name || __("Sans employé");
		return __("{0} pers.", [String(selected.length)]);
	}

	function renderFilter() {
		const $el = $filter();
		if (!$el.length) return;

		$el.find(".vt-cal-emp-filter__value").text(selectedLabel());
		$el.find(".vt-cal-emp-filter__btn").attr("aria-expanded", state.menuOpen ? "true" : "false");
		$el.find(".vt-cal-emp-filter__menu").prop("hidden", !state.menuOpen);

		const $list = $el.find(".vt-cal-emp-filter__list");
		const rows = state.employees;
		if (!rows.length) {
			$list.html(
				`<p class="vt-cal-emp-filter__empty">${escapeHtml(__("Aucun employé sur cette période"))}</p>`
			);
			return;
		}

		$list.html(
			rows
				.map((row) => {
					const key = empKey(row.name);
					const checked = isVisible(row.name) ? " checked" : "";
					const color = safeColor(row.color);
					const label = row.employee_name || row.name || __("Sans employé");
					const count =
						row.event_count != null
							? ` <span class="vt-cal-emp-filter__badge">${row.event_count}</span>`
							: "";
					return `<label class="vt-cal-emp-filter__row">
						<input type="checkbox" class="vt-cal-emp-filter__cb" value="${escapeHtml(key)}"${checked} />
						<span class="vt-cal-emp-filter__swatch" style="background:${color}"></span>
						<span class="vt-cal-emp-filter__name">${escapeHtml(label)}</span>${count}
					</label>`;
				})
				.join("")
		);
	}

	function onCheckboxChange(ev) {
		const key = ev.target.value;
		if (ev.target.checked) {
			state.userUnchecked.delete(key);
		} else {
			state.userUnchecked.add(key);
		}
		renderFilter();
		applyVisibility();
	}

	function selectAll(all) {
		if (all) {
			state.employees.forEach((row) => state.userUnchecked.delete(empKey(row.name)));
		} else {
			state.employees.forEach((row) => state.userUnchecked.add(empKey(row.name)));
		}
		renderFilter();
		applyVisibility();
	}

	function employeesFromEvents(cal, hint) {
		if (empHelpers().employeesFromEvents) {
			return empHelpers().employeesFromEvents(cal, hint, __("Sans employé"));
		}
		const events = collectCalendarEvents(cal, hint);
		if (!events.length) return [];
		const counts = new Map();
		const colors = new Map();
		events.forEach((ev) => {
			const name = eventEmployee(ev);
			const key = empKey(name);
			counts.set(key, (counts.get(key) || 0) + 1);
			if (!colors.has(key)) {
				const color = ev.backgroundColor || (ev.extendedProps && ev.extendedProps.color) || ev.color;
				if (color) colors.set(key, color);
			}
		});
		return Array.from(counts.entries()).map(([key, event_count]) => ({
			name: key === NONE ? "" : key,
			employee_name: key === NONE ? __("Sans employé") : key,
			color: colors.get(key) || "#94a3b8",
			event_count,
		}));
	}

	function resolveNames(rows) {
		const ids = rows.map((r) => r.name).filter(Boolean);
		if (!ids.length) {
			return Promise.resolve(rows);
		}
		return frappe.db
			.get_list("Employee", {
				filters: { name: ["in", ids] },
				fields: ["name", "employee_name", "custom_couleur"],
				limit: 500,
			})
			.then((list) => {
				const map = {};
				(list || []).forEach((e) => {
					map[e.name] = e;
				});
				return rows.map((row) => {
					const d = map[row.name];
					if (!d) return row;
					return {
						...row,
						employee_name: d.employee_name || row.employee_name,
						color: d.custom_couleur || row.color,
					};
				});
			})
			.catch(() => rows);
	}

	function applyEmployeeRows(rows, { allowEmpty = false } = {}) {
		if ((!rows || !rows.length) && !allowEmpty && state.employees.length) {
			renderFilter();
			return;
		}
		state.employees = rows || [];
		renderFilter();
	}

	function syncEmployeesFromEvents(cal, hint) {
		const fallback = employeesFromEvents(cal, hint);
		if (!fallback.length) {
			return;
		}
		state.employees = mergeEmployeeRows(fallback, state.employees);
		renderFilter();
	}

	function applyApiOrFallback(cal, rangeKey, apiRows) {
		if (state.rangeKey !== rangeKey) return;
		const eventRows = employeesFromEvents(cal);
		const merged = mergeEmployeeRows(eventRows, apiRows);
		applyEmployeeRows(merged, { allowEmpty: !eventRows.length && !apiRows.length });
		applyVisibility();
	}

	function refreshEmployees(cal, info) {
		if (!cal) return;
		state.cal = cal;
		const { start, end } = rangeFromInfo(cal, info || {});
		const filters = readListFilters(cal);
		const rangeKey = `${start}|${end}|${JSON.stringify(filters)}`;
		state.rangeKey = rangeKey;

		const alreadyLoaded = employeesFromEvents(cal);
		if (alreadyLoaded.length) {
			applyEmployeeRows(mergeEmployeeRows(alreadyLoaded, state.employees));
		}

		if (!start || !end) {
			resolveNames(alreadyLoaded).then((rows) => applyApiOrFallback(cal, rangeKey, rows));
			return;
		}

		const args = { start, end };
		if (filters.length) args.filters = filters;

		const book = state.employeeFetch;
		const plan = empHelpers().planCalendarEmployeeFetch;
		const decision = typeof plan === "function" ? plan(book, rangeKey) : book.fetchedKey === rangeKey ? "skip" : "schedule";
		if (decision !== "schedule") return;
		book.queuedKey = rangeKey;
		if (book.timer) clearTimeout(book.timer);
		book.timer = setTimeout(() => {
			book.timer = null;
			const begin = empHelpers().beginCalendarEmployeeFetch;
			const started = typeof begin === "function" ? begin(book, rangeKey) : true;
			if (!started) return;
			const finish = empHelpers().finishCalendarEmployeeFetch;
			const done = (ok) => {
				if (typeof finish === "function") finish(book, rangeKey, ok);
				else if (ok) book.fetchedKey = rangeKey;
			};
			frappe.call({
				method: METHOD,
				args,
				callback: (r) => {
					const failed = Boolean(r && r.exc);
					done(!failed);
					if (failed) {
						resolveNames(employeesFromEvents(cal)).then((rows) => applyApiOrFallback(cal, rangeKey, rows));
						return;
					}
					applyApiOrFallback(cal, rangeKey, asEmployeeRows(r && r.message));
				},
				error: () => {
					done(false);
					resolveNames(employeesFromEvents(cal)).then((rows) => applyApiOrFallback(cal, rangeKey, rows));
				},
			});
		}, 40);
	}

	function filterHost(cal) {
		const lv = cal.list_view;
		if (lv) {
			if (lv.page && lv.page.page_form && lv.page.page_form.length && lv.page.page_form.is(":visible")) {
				return lv.page.page_form;
			}
			const wrapper = lv.page && lv.page.wrapper;
			if (wrapper) {
				const $std = $(wrapper)
					.find(".page-form:visible, .standard-filter-section:visible, .filter-section:visible")
					.first();
				if ($std.length) return $std;
			}
			if (lv.$page) {
				const $fromList = lv.$page.find(".page-form:visible, .filter-section:visible").first();
				if ($fromList.length) return $fromList;
			}
		}
		return null;
	}

	function injectFilter(cal) {
		if ($(document).find(".vt-cal-emp-filter").length) return;

		const $el = $(`
			<div class="vt-cal-emp-filter" data-vt-cal-emp-filter="1">
				<button type="button" class="vt-cal-emp-filter__btn" aria-expanded="false" aria-haspopup="true">
					<span class="vt-cal-emp-filter__label">${escapeHtml(__("Employés"))}</span>
					<span class="vt-cal-emp-filter__value">${escapeHtml(__("Tous"))}</span>
				</button>
				<div class="vt-cal-emp-filter__menu" hidden>
					<div class="vt-cal-emp-filter__actions">
						<button type="button" class="vt-cal-emp-filter__link" data-action="all">${escapeHtml(
							__("Tout")
						)}</button>
						<button type="button" class="vt-cal-emp-filter__link" data-action="none">${escapeHtml(
							__("Aucun")
						)}</button>
					</div>
					<div class="vt-cal-emp-filter__list" role="group" aria-label="${escapeHtml(__("Employés"))}"></div>
				</div>
			</div>
		`);

		const $host = filterHost(cal);
		if ($host && $host.length) {
			$host.append($el);
		} else {
			const $bar = $('<div class="vt-cal-filterbar"></div>').append($el);
			if (cal.$wrapper && cal.$wrapper.length) {
				if (cal.$toolbar && cal.$toolbar.length) {
					cal.$toolbar.append($el);
				} else {
					cal.$wrapper.prepend($bar);
				}
			} else if (cal.$cal && cal.$cal.length) {
				cal.$cal.before($bar);
			}
		}

		$el.on("click", ".vt-cal-emp-filter__btn", (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			state.menuOpen = !state.menuOpen;
			renderFilter();
		});
		$el.on("change", ".vt-cal-emp-filter__cb", onCheckboxChange);
		$el.on("click", "[data-action=all]", () => selectAll(true));
		$el.on("click", "[data-action=none]", () => selectAll(false));
	}

	function closeMenuOnOutside(ev) {
		if (!state.menuOpen) return;
		if (ev.target.closest && ev.target.closest(".vt-cal-emp-filter")) return;
		state.menuOpen = false;
		renderFilter();
	}

	function bindCalendar(cal) {
		if (cal.__vt_emp_bound) return;
		const fc = cal.fullCalendar;
		if (!fc) return;
		cal.__vt_emp_bound = true;
		if (!cal.__vt_layout_resize) {
			cal.__vt_layout_resize = () => {
				applyCalendarChrome(true);
				applyCalendarHeight(cal);
				const stack = empHelpers().stackMobileTimeGrid;
				if (typeof stack === "function") stack(document, window.innerWidth);
			};
			$(window).on("resize.vt-event-calendar", frappe.utils && frappe.utils.debounce
				? frappe.utils.debounce(cal.__vt_layout_resize, 200)
				: cal.__vt_layout_resize);
		}
		// datesSet est déjà branché dans setup_options. Un second fc.on("datesSet")
		// relançait get_calendar_employees à chaque affichage.
		const view = fc.view || (typeof fc.getView === "function" && fc.getView());
		if (view && (view.activeStart || view.activeEnd)) {
			refreshEmployees(cal, { start: view.activeStart, end: view.activeEnd });
		} else {
			syncEmployeesFromEvents(cal);
		}
	}

	function attach(cal) {
		if (!cal || cal.doctype !== "Event") return;
		state.cal = cal;
		applyCalendarChrome(true);
		applyCalendarHeight(cal);
		injectFilter(cal);
		bindCalendar(cal);
		renderFilter();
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
			return orig.apply(this, args);
		};
		frappe.set_route.__vt_event_name_patched = true;
	}

	// Dokos 5.61 (Espresso) : prepare_colors ne pose plus le hex en fond.
	// Hors palette, backgroundColor devient
	// color-mix(in oklab, hex 35%, var(--surface-base)) — pastel illisible
	// pour les couleurs employé (Employee.custom_couleur, repli #FFEE00).
	// On réécrit seulement les propriétés d'affichage FullCalendar, après
	// prepare_events upstream, et seulement pour le doctype Event.
	// Le champ `color` (donnée) n'est pas modifié. Pas de setProp : le
	// correctif eventsSet / vt-cal-hidden ne doit pas être rejoué ici.
	const DEFAULT_EVENT_COLOR = "#ffee00";
	const DARK_TEXT = "#1f1f1f";
	const LIGHT_TEXT = "#ffffff";
	const BORDER_DARKEN = 0.15;

	function normalizeHex(color) {
		if (typeof color !== "string") return "";
		const trimmed = color.trim();
		if (!trimmed || trimmed.charAt(0) !== "#") return "";
		let body = trimmed.slice(1);
		if (/^[0-9a-fA-F]{3}$/.test(body) || /^[0-9a-fA-F]{4}$/.test(body)) {
			body = body
				.split("")
				.map((ch) => ch + ch)
				.join("");
		}
		if (/^[0-9a-fA-F]{8}$/.test(body)) body = body.slice(0, 6);
		if (!/^[0-9a-fA-F]{6}$/.test(body)) return "";
		return "#" + body.toLowerCase();
	}

	function relativeLuminance(color) {
		const hex = normalizeHex(color);
		if (!hex) return 0;
		const channel = (start) => {
			const value = parseInt(hex.slice(start, start + 2), 16) / 255;
			return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
		};
		return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
	}

	function contrastRatio(a, b) {
		const hi = Math.max(a, b);
		const lo = Math.min(a, b);
		return (hi + 0.05) / (lo + 0.05);
	}

	function textColorForHex(color) {
		const hex = normalizeHex(color) || DEFAULT_EVENT_COLOR;
		const L = relativeLuminance(hex);
		const onDarkText = contrastRatio(L, relativeLuminance(DARK_TEXT));
		const onLightText = contrastRatio(L, 1);
		return onDarkText >= onLightText ? DARK_TEXT : LIGHT_TEXT;
	}

	function darkenHex(color) {
		const hex = normalizeHex(color);
		if (!hex) return "";
		const factor = 1 - BORDER_DARKEN;
		const channel = (start) => {
			const value = Math.round(parseInt(hex.slice(start, start + 2), 16) * factor);
			const clamped = Math.max(0, Math.min(255, value));
			return clamped.toString(16).padStart(2, "0");
		};
		return "#" + channel(1) + channel(3) + channel(5);
	}

	function normalizeColorStyle(style) {
		const raw = String(style || "")
			.trim()
			.toLowerCase();
		if (raw === "border" || raw === "bordure") return "Border";
		return "Background";
	}

	function isAllDayEvent(d) {
		if (typeof cint === "function") {
			if (cint(d.allDay)) return true;
		} else if (d.allDay === true || d.allDay === 1 || d.allDay === "1") {
			return true;
		}
		const dateOnly = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
		return Boolean(dateOnly(d.start) && (!d.end || dateOnly(d.end)));
	}

	function isOutlinedEvent(d, style) {
		if (!d || typeof d !== "object") return false;
		const classes = Array.isArray(d.classNames) ? d.classNames : [];
		if (classes.indexOf("fc-event--tentative") !== -1) return true;
		const normalized = normalizeColorStyle(style);
		const views = typeof frappe !== "undefined" && frappe.views ? frappe.views : null;
		if (views && typeof views.is_outlined_event === "function") {
			try {
				return Boolean(views.is_outlined_event(normalized, d));
			} catch (_e) {
				/* repli local, même règle que Dokos */
			}
		}
		if (normalized !== "Border") return false;
		return !isAllDayEvent(d);
	}

	function resolveEmployeeHex(d) {
		const candidates = [d && d.color, d && d.extendedProps && d.extendedProps.color];
		let sawNonHex = false;
		for (let i = 0; i < candidates.length; i++) {
			const candidate = candidates[i];
			if (candidate == null || String(candidate).trim() === "") continue;
			const hex = normalizeHex(String(candidate));
			if (hex) return { apply: true, hex: hex };
			sawNonHex = true;
		}
		if (sawNonHex) return { apply: false, hex: "" };
		return { apply: true, hex: DEFAULT_EVENT_COLOR };
	}

	function applySolidEventColors(d, style) {
		if (!d || typeof d !== "object") return d;
		const resolved = resolveEmployeeHex(d);
		if (!resolved.apply) return d;
		const hex = resolved.hex;
		// Mode Bordure (Calendar View / System Settings) : Dokos ne remplit
		// que les événements journée entière. Les créneaux horaires restent
		// en contour, avec le hex employé sur la bordure.
		if (isOutlinedEvent(d, style)) {
			d.backgroundColor = "var(--card-bg)";
			d.borderColor = hex;
			d.textColor = "var(--ink-gray-9)";
			if (!Array.isArray(d.classNames)) d.classNames = [];
			if (d.classNames.indexOf("fc-event--outlined") === -1) {
				d.classNames.push("fc-event--outlined");
			}
			return d;
		}
		d.backgroundColor = hex;
		d.borderColor = darkenHex(hex);
		d.textColor = textColorForHex(hex);
		return d;
	}

	function paintSolidEventElement(info) {
		// Dokos force `border: none !important` sur les événements remplis.
		// L'inline sans !important de FullCalendar ne gagne pas : on repose
		// fond, texte et bordure sur l'élément, sans muter l'EventApi.
		if (!info || !info.el || !info.el.style || typeof info.el.style.setProperty !== "function") {
			return;
		}
		if (info.el.classList && info.el.classList.contains("fc-event--outlined")) return;
		const ev = info.event || {};
		if (!ev.backgroundColor || String(ev.backgroundColor).indexOf("color-mix(") === 0) return;
		info.el.style.setProperty("background-color", ev.backgroundColor, "important");
		if (ev.textColor) info.el.style.setProperty("color", ev.textColor, "important");
		if (ev.borderColor) {
			info.el.style.setProperty("border-style", "solid", "important");
			info.el.style.setProperty("border-width", "1px", "important");
			info.el.style.setProperty("border-color", ev.borderColor, "important");
		}
	}

	function patchCalendarClass() {
		const Calendar = frappe.views && frappe.views.Calendar;
		if (!Calendar || Calendar.prototype.__vt_emp_patched) {
			return Boolean(Calendar);
		}
		const proto = Calendar.prototype;

		const origPrepare = proto.prepare_events;
		if (typeof origPrepare === "function") {
			proto.prepare_events = function (events) {
				const prepared = origPrepare.call(this, events);
				if (this.doctype !== "Event") return prepared;
				const stamp = empHelpers().stampPreparedEvent;
				const style = this.event_color_style;
				return (prepared || []).map((d) => {
					let event = d;
					if (stamp) {
						event = stamp(d, { eventDocName, eventFormHref }) || d;
					} else if (d && typeof d === "object") {
						const name = eventDocName(d.name || d.id || d);
						if (name) d.name = name;
						if (d.calendar_instance_id) {
							d.id = d.calendar_instance_id;
						} else if (name) {
							d.id = name;
						}
						const emps = eventEmployees(d);
						d.vt_employees = emps;
						d.custom_employé = emps[0] || "";
						d.extendedProps = Object.assign({}, d.extendedProps, {
							custom_employé: d.custom_employé,
							vt_employees: emps,
							calendar_instance_id: d.calendar_instance_id || "",
							name: name || d.name,
						});
					}
					return applySolidEventColors(event, style);
				});
			};
		}

		const origGetUpdateArgs = proto.get_update_args;
		if (typeof origGetUpdateArgs === "function") {
			proto.get_update_args = function (event) {
				const result = origGetUpdateArgs.apply(this, arguments);
				if (this.doctype !== "Event") return result;
				return rewriteUpdateArgs(result, event);
			};
		}

		const origUpdate = proto.update_event;
		if (typeof origUpdate === "function") {
			proto.update_event = function (event, revertFunc) {
				if (this.doctype === "Event" && event) {
					const name = eventDocName(event);
					if (name && frappe.model && typeof frappe.model.remove_from_locals === "function") {
						frappe.model.remove_from_locals(this.doctype, name);
					}
				}
				return origUpdate.apply(this, arguments);
			};
		}

		const origSetup = proto.setup_options;
		if (typeof origSetup === "function") {
			proto.setup_options = function (defaults) {
				origSetup.call(this, defaults);
				if (this.doctype !== "Event" || !this.cal_options) return;
				const layout = calendarLayoutOptions(window.innerWidth);
				this.cal_options.height = layout.height;
				this.cal_options.expandRows = layout.expandRows;
				// Dokos branche le popover et la carte au survol dans eventDidMount
				// (addEventPopup, add_hover_card). On les neutralise avant le
				// rendu : pas de listener de clic ni de focus, donc pas de
				// carte blanche par-dessus le drawer (bureau et iPhone).
				this.addEventPopup = function vtDisabledEventPopover() {};
				this.removeEventPopup = function vtDisabledEventPopover() {};
				this.add_hover_card = function vtDisabledEventHoverCard() {};
				const prevMount = this.cal_options.eventDidMount;
				this.cal_options.eventDidMount = (info) => {
					if (typeof prevMount === "function") prevMount.call(this, info);
					markEventEl(info);
					paintSolidEventElement(info);
				};
				this.cal_options.eventClick = (info) => {
					const name = eventDocName(info && (info.event || info));
					if (!name) return;
					const jsEvent = info && info.jsEvent;
					if (jsEvent && typeof jsEvent.preventDefault === "function") jsEvent.preventDefault();
					const title = (info.event && info.event.title) || "";
					const open = frappe.vt && frappe.vt.open_event_drawer;
					if (typeof open === "function") open(name, title);
				};
				const prevDatesSet = this.cal_options.datesSet;
				this.cal_options.datesSet = (info) => {
					if (typeof prevDatesSet === "function") prevDatesSet.call(this, info);
					refreshEmployees(this, info);
				};
				const prevEventsSet = this.cal_options.eventsSet;
				this.cal_options.eventsSet = (events) => {
					if (typeof prevEventsSet === "function") prevEventsSet.call(this, events);
					syncEmployeesFromEvents(this, events);
					applyVisibility();
					const stack = () => {
						const fn = empHelpers().stackMobileTimeGrid;
						if (typeof fn === "function") fn(document, window.innerWidth);
					};
					if (typeof requestAnimationFrame === "function") requestAnimationFrame(stack);
					else stack();
				};
			};
		}

		const origMake = proto.make;
		if (typeof origMake === "function") {
			proto.make = function () {
				origMake.apply(this, arguments);
				if (this.doctype === "Event") attach(this);
			};
		}

		const origSetHeight = proto.set_calendar_height;
		if (typeof origSetHeight === "function") {
			proto.set_calendar_height = function () {
				if (this.doctype === "Event" && calendarLayoutOptions(window.innerWidth).height === "auto") {
					applyCalendarHeight(this);
					return;
				}
				return origSetHeight.apply(this, arguments);
			};
		}

		proto.__vt_emp_patched = true;
		return true;
	}

	function attachIfReady() {
		const route = frappe.get_route ? frappe.get_route() : [];
		if (!isEventCalendarRoute(route)) {
			state.menuOpen = false;
			applyCalendarChrome(false);
			return;
		}
		applyCalendarChrome(true);
		const cal = cur_list && cur_list.calendar;
		if (cal && cal.fullCalendar) attach(cal);
	}

	function boot() {
		patchSetRoute();
		patchCalendarClass();
		attachIfReady();
	}

	frappe.vt_cal_employees.is_visible = isVisible;
	frappe.vt_cal_employees.event_employee = eventEmployee;
	frappe.vt_cal_employees.event_employees = eventEmployees;
	frappe.vt_cal_employees.event_doc_name = eventDocName;
	frappe.vt_cal_employees.event_form_href = eventFormHref;
	frappe.vt_cal_employees.rewrite_update_args = rewriteUpdateArgs;
	frappe.vt_cal_employees.serialize_calendar_date = serializeCalendarDate;
	frappe.vt_cal_employees.sanitize_calendar_filters = sanitizeCalendarFilters;
	frappe.vt_cal_employees.employees_from_events = employeesFromEvents;
	frappe.vt_cal_employees.attach = attach;
	frappe.vt_cal_employees.normalize_event_hex = normalizeHex;
	frappe.vt_cal_employees.relative_luminance = relativeLuminance;
	frappe.vt_cal_employees.text_color_for_hex = textColorForHex;
	frappe.vt_cal_employees.darken_event_hex = darkenHex;
	frappe.vt_cal_employees.apply_solid_event_colors = applySolidEventColors;

	$(document).on("click.vt-cal-emp-filter", closeMenuOnOutside);

	const started = Date.now();
	const timer = setInterval(() => {
		if (patchCalendarClass() || Date.now() - started > 15000) {
			clearInterval(timer);
			attachIfReady();
		}
	}, 40);

	if (frappe.router && typeof frappe.router.on === "function") {
		frappe.router.on("change", () => {
			patchSetRoute();
			patchCalendarClass();
			setTimeout(attachIfReady, 50);
		});
	}

	if (frappe.after_ajax) {
		frappe.after_ajax(boot);
	} else {
		boot();
	}
})();
