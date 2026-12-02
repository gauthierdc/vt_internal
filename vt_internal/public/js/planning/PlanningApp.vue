<template>
	<div class="vtp" :class="{ mobile }">
		<div class="vtp-toolbar">
			<div class="vtp-row">
				<div class="vtp-nav">
					<button
						type="button"
						class="vtp-icon-btn"
						:aria-label="__('Précédent')"
						@click="go('prev')"
					>
						‹
					</button>
					<button
						type="button"
						class="vtp-icon-btn"
						:aria-label="__('Suivant')"
						@click="go('next')"
					>
						›
					</button>
				</div>
				<h2 class="vtp-title">{{ titleText }}</h2>
				<button type="button" class="vtp-today" @click="go('today')">
					{{ __("Aujourd'hui") }}
				</button>
				<button
					v-if="mobile"
					type="button"
					class="vtp-icon-btn vtp-filter-btn"
					:class="{ on: filterActive }"
					:aria-label="__('Filtres')"
					:aria-expanded="filterSheet ? 'true' : 'false'"
					@click="filterSheet = true"
				>
					<svg viewBox="0 0 24 24" aria-hidden="true">
						<path d="M4 6h16M7 12h10M10 18h4" />
					</svg>
				</button>
			</div>
			<div class="vtp-row vtp-row-second">
				<button
					v-if="myEmployee"
					type="button"
					class="vtp-mine"
					:class="{ on: filters.mine }"
					:aria-pressed="filters.mine ? 'true' : 'false'"
					@click="toggleMine"
				>
					{{ __("Mon calendrier") }}
				</button>
				<div class="vtp-seg" role="tablist" :aria-label="__('Vue')">
					<button
						v-for="item in viewChoices"
						:key="item.id"
						type="button"
						role="tab"
						:class="{ on: viewName === item.id }"
						:aria-selected="viewName === item.id ? 'true' : 'false'"
						@click="setView(item.id)"
					>
						{{ item.label }}
					</button>
				</div>
				<div v-if="!mobile" class="vtp-filters">
					<div class="vt-cal-emp-filter" data-vt-cal-emp-filter="1">
						<button
							type="button"
							class="vt-cal-emp-filter__btn"
							:aria-expanded="menuOpen ? 'true' : 'false'"
							@click.stop="menuOpen = !menuOpen"
						>
							<span class="vt-cal-emp-filter__label">{{ __("Employés") }}</span>
							<span class="vt-cal-emp-filter__value">{{ filterLabel }}</span>
						</button>
						<div v-if="menuOpen" class="vt-cal-emp-filter__menu">
							<div class="vt-cal-emp-filter__actions">
								<button
									type="button"
									class="vt-cal-emp-filter__link"
									@click="selectAll(true)"
								>
									{{ __("Tous") }}
								</button>
								<button
									type="button"
									class="vt-cal-emp-filter__link"
									@click="selectAll(false)"
								>
									{{ __("Aucun") }}
								</button>
							</div>
							<div
								class="vt-cal-emp-filter__list"
								role="group"
								:aria-label="__('Employés')"
							>
								<p v-if="!employees.length" class="vt-cal-emp-filter__empty">
									{{ __("Aucun employé sur cette période") }}
								</p>
								<label
									v-for="row in employees"
									:key="row.name || 'none'"
									class="vt-cal-emp-filter__row"
								>
									<input
										type="checkbox"
										class="vt-cal-emp-filter__cb"
										:checked="isChecked(row.name)"
										@change="toggleEmployee(row.name)"
									/>
									<span
										class="vt-cal-emp-filter__swatch"
										:style="{ background: row.color || '#94a3b8' }"
									></span>
									<span class="vt-cal-emp-filter__name">{{
										row.employee_name || row.name || __("Sans employé")
									}}</span>
									<span
										v-if="row.event_count != null"
										class="vt-cal-emp-filter__badge"
										>{{ row.event_count }}</span
									>
								</label>
							</div>
						</div>
					</div>
					<DropSelect
						icon="🏢"
						:model-value="filters.company || ''"
						:all-label="__('Toutes les sociétés')"
						:options="companyOptions"
						@update:model-value="setCompany"
					/>
				</div>
			</div>
		</div>

		<p v-if="error" class="vtp-error">{{ error }}</p>
		<div class="vtp-cal" :class="{ loading }">
			<div ref="calEl"></div>
		</div>

		<div v-if="!mobile && menuOpen" class="vtp-menu-backdrop" @click="menuOpen = false"></div>

		<div v-if="mobile && filterSheet" class="vtp-sheet-scrim" @click="filterSheet = false">
			<section class="vtp-sheet" role="dialog" :aria-label="__('Filtres')" @click.stop>
				<div class="vtp-sheet-grip"></div>
				<div class="vtp-sheet-head">
					<h3>{{ __("Filtres") }}</h3>
					<button
						type="button"
						class="vtp-icon-btn"
						:aria-label="__('Fermer')"
						@click="filterSheet = false"
					>
						×
					</button>
				</div>
				<div class="vt-cal-emp-filter inline" data-vt-cal-emp-filter="1">
					<div class="vt-cal-emp-filter__menu inline">
						<div class="vt-cal-emp-filter__actions">
							<button
								type="button"
								class="vt-cal-emp-filter__link"
								@click="selectAll(true)"
							>
								{{ __("Tous") }}
							</button>
							<button
								type="button"
								class="vt-cal-emp-filter__link"
								@click="selectAll(false)"
							>
								{{ __("Aucun") }}
							</button>
						</div>
						<div
							class="vt-cal-emp-filter__list"
							role="group"
							:aria-label="__('Employés')"
						>
							<p v-if="!employees.length" class="vt-cal-emp-filter__empty">
								{{ __("Aucun employé sur cette période") }}
							</p>
							<label
								v-for="row in employees"
								:key="'m-' + (row.name || 'none')"
								class="vt-cal-emp-filter__row"
							>
								<input
									type="checkbox"
									class="vt-cal-emp-filter__cb"
									:checked="isChecked(row.name)"
									@change="toggleEmployee(row.name)"
								/>
								<span
									class="vt-cal-emp-filter__swatch"
									:style="{ background: row.color || '#94a3b8' }"
								></span>
								<span class="vt-cal-emp-filter__name">{{
									row.employee_name || row.name || __("Sans employé")
								}}</span>
								<span
									v-if="row.event_count != null"
									class="vt-cal-emp-filter__badge"
									>{{ row.event_count }}</span
								>
							</label>
						</div>
					</div>
				</div>
				<DropSelect
					icon="🏢"
					:model-value="filters.company || ''"
					:all-label="__('Toutes les sociétés')"
					:options="companyOptions"
					@update:model-value="setCompany"
				/>
			</section>
		</div>
	</div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import DropSelect from "../planning_chantiers/DropSelect.vue";
import { employeeFilterLabel } from "./helpers.js";
import {
	Calendar,
	dayGridPlugin,
	frLocale,
	interactionPlugin,
	timeGridPlugin,
} from "../lib/fullcalendar.js";
import { calendarLayoutOptions } from "../event_calendar_employees.js";
import {
	PLANNING_MOBILE_MAX_PX,
	blocksForDisplay,
	creationFromPointer,
	employeeForNewEvent,
	eventClickAction,
	initialPlanningView,
	selectionGestureOptions,
	slotBounds,
	toCalendarEvent,
	visibleBlocks,
} from "./helpers.js";

const props = defineProps({ store: { type: Object, required: true } });

const calEl = ref(null);
const menuOpen = ref(false);
const filterSheet = ref(false);
const titleText = ref("");
const viewName = ref("");
const mobile = ref(typeof window !== "undefined" && window.innerWidth < PLANNING_MOBILE_MAX_PX);
let calendar = null;
let creating = false;
let rangeKey = "";

const filters = computed(() => props.store.filters);
const employees = computed(() => props.store.employees || []);
const loading = computed(() => props.store.loading);
const error = computed(() => props.store.error);
const myEmployee = computed(() => props.store.myEmployee || null);
const companyOptions = computed(() =>
	(props.store.companies || []).map((name) => ({ value: name, label: name }))
);
const viewChoices = computed(() => [
	{ id: "dayGridMonth", label: __("Mois") },
	{ id: "timeGridWeek", label: __("Semaine") },
	{ id: "timeGridDay", label: __("Jour") },
]);
const filterActive = computed(
	() => Boolean(filters.value.company) || (filters.value.unchecked || []).length > 0
);
const filterLabel = computed(() =>
	employeeFilterLabel(
		employees.value,
		filters.value.unchecked,
		typeof __ === "function" ? __ : (text) => text
	)
);

function ymd(date) {
	const pad = (n) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function shortTitle(date, view) {
	if (!date) return "";
	if (view === "dayGridMonth") {
		return new Intl.DateTimeFormat("fr-FR", { month: "short", year: "numeric" }).format(date);
	}
	if (view === "timeGridDay") {
		return new Intl.DateTimeFormat("fr-FR", {
			weekday: "short",
			day: "numeric",
			month: "short",
		}).format(date);
	}
	return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(date);
}

function isChecked(name) {
	return !(filters.value.unchecked || []).includes(name || "");
}

function toggleEmployee(name) {
	const key = name || "";
	const list = (filters.value.unchecked || []).slice();
	const index = list.indexOf(key);
	if (index === -1) list.push(key);
	else list.splice(index, 1);
	filters.value.unchecked = list;
	if (filters.value.mine) filters.value.mine = false;
	props.store.persist();
	refreshEvents();
}

function selectAll(on) {
	filters.value.unchecked = on ? [] : employees.value.map((row) => row.name || "");
	if (filters.value.mine) filters.value.mine = false;
	props.store.persist();
	refreshEvents();
}

function toggleMine() {
	if (!myEmployee.value) return;
	filters.value.mine = !filters.value.mine;
	props.store.persist();
	refreshEvents();
}

function setCompany(value) {
	filters.value.company = value || "";
	props.store.persist();
	if (props.store.rangeStart) props.store.reload(props.store.rangeStart, props.store.rangeEnd);
}

function go(action) {
	if (!calendar) return;
	if (action === "prev") calendar.prev();
	else if (action === "next") calendar.next();
	else calendar.today();
}

function setView(view) {
	if (!calendar) return;
	viewName.value = view;
	calendar.changeView(view);
}

function shownBlocks() {
	const visible = visibleBlocks(props.store.blocks, filters.value.unchecked, {
		mine: filters.value.mine,
		myEmployee: myEmployee.value && myEmployee.value.name,
	});
	return blocksForDisplay(visible);
}

function openCreated({ start, end, allDay, tap }) {
	if (!start || creating) return;
	creating = true;
	setTimeout(() => {
		creating = false;
	}, 450);
	const employee = employeeForNewEvent({
		mine: filters.value.mine,
		myEmployee: myEmployee.value && myEmployee.value.name,
		rows: employees.value,
		unchecked: filters.value.unchecked,
	});
	const opts = creationFromPointer({
		start,
		end,
		allDay,
		tap,
		company: filters.value.company,
		employee,
	});
	if (calendar) calendar.unselect();
	if (props.store.createEvent) props.store.createEvent(opts);
}

function refreshEvents() {
	if (!calendar) return;
	const bounds = slotBounds(props.store.blocks);
	calendar.setOption("slotMinTime", bounds.slotMinTime);
	calendar.setOption("slotMaxTime", bounds.slotMaxTime);
	calendar.batchRendering(() => {
		calendar.removeAllEvents();
		shownBlocks().forEach((block) => {
			const event = toCalendarEvent(block, { canWrite: props.store.canWrite });
			if (event) calendar.addEvent(event);
		});
	});
}

function onSelect(info) {
	if (!info) return;
	openCreated({ start: info.start, end: info.end, allDay: Boolean(info.allDay), tap: false });
}

function onDateClick(info) {
	if (!info || !mobile.value || !calendar) return;
	const view = calendar.view && calendar.view.type;
	if (view !== "timeGridDay" && view !== "timeGridWeek") return;
	const target = info.jsEvent && info.jsEvent.target;
	if (target && target.closest && target.closest(".fc-event")) return;
	openCreated({ start: info.date, allDay: Boolean(info.allDay), tap: true });
}

function persistMove(info) {
	const event = info && info.event;
	const name = event && event.extendedProps && event.extendedProps.name;
	if (!name || !props.store.moveEvent) {
		if (info && info.revert) info.revert();
		return;
	}
	props.store.moveEvent({
		name,
		start: event.start,
		end: event.end,
		revert: () => info.revert && info.revert(),
	});
}

function onDates(info) {
	if (!info || !info.start || !info.end) return;
	const view = info.view && info.view.type;
	if (view) {
		filters.value.view = view;
		viewName.value = view;
	}
	const anchor = info.view && info.view.currentStart;
	if (anchor) filters.value.date = ymd(anchor);
	titleText.value = mobile.value
		? shortTitle(anchor, view)
		: (info.view && info.view.title) || shortTitle(anchor, view);
	props.store.persist();
	const start = ymd(info.start);
	const end = ymd(info.end);
	const key = `${start}|${end}|${filters.value.company || ""}`;
	props.store.rangeStart = start;
	props.store.rangeEnd = end;
	if (key === rangeKey) return;
	rangeKey = key;
	props.store.reload(start, end);
}

function onResize() {
	const next = window.innerWidth < PLANNING_MOBILE_MAX_PX;
	const changed = next !== mobile.value;
	mobile.value = next;
	if (!next) filterSheet.value = false;
	if (!calendar) return;
	const layout = calendarLayoutOptions(window.innerWidth);
	calendar.setOption("height", layout.height);
	calendar.setOption("expandRows", layout.expandRows);
	const gesture = selectionGestureOptions(window.innerWidth);
	calendar.setOption("selectMinDistance", gesture.selectMinDistance);
	if (changed) refreshEvents();
	if (calendar.view) {
		titleText.value = mobile.value
			? shortTitle(calendar.view.currentStart, calendar.view.type)
			: calendar.view.title;
	}
}

function paintEvent(info) {
	if (!info || !info.el || !info.el.style) return;
	const extra = (info.event && info.event.extendedProps) || {};
	const name = extra.name;
	if (name && info.el.dataset) {
		info.el.dataset.eventName = name;
		if (extra.employee) info.el.dataset.employee = extra.employee;
	}
	const stripe = extra.stripe;
	if (stripe) {
		info.el.style.setProperty("background-color", extra.color || "#5c6b7a", "important");
		info.el.style.setProperty("background-image", stripe, "important");
		info.el.style.setProperty("color", "#ffffff", "important");
		return;
	}
	const bg = info.event && info.event.backgroundColor;
	if (!bg) return;
	info.el.style.setProperty("background-image", "none", "important");
	info.el.style.setProperty("background-color", bg, "important");
	info.el.style.setProperty("border-color", info.event.borderColor || bg, "important");
	if (info.event.textColor)
		info.el.style.setProperty("color", info.event.textColor, "important");
}

function eventContent(arg) {
	const wrap = document.createElement("div");
	wrap.className = "vt-fc-body";
	const people = (arg.event && arg.event.extendedProps && arg.event.extendedProps.people) || [];
	const grouped = arg.event && arg.event.extendedProps && arg.event.extendedProps.grouped;
	if (arg.timeText) {
		const time = document.createElement("div");
		time.className = "vt-fc-time";
		time.textContent = arg.timeText;
		wrap.appendChild(time);
	}
	const title = document.createElement("div");
	title.className = "vt-fc-title";
	title.textContent = (arg.event && arg.event.title) || "";
	wrap.appendChild(title);
	if (grouped && people.length) {
		people.forEach((person) => {
			const line = document.createElement("div");
			line.className = "vt-fc-who";
			line.textContent = person.employee_name || person.employee || "";
			wrap.appendChild(line);
		});
	} else {
		const who = arg.event && arg.event.extendedProps && arg.event.extendedProps.employee_name;
		if (who) {
			const line = document.createElement("div");
			line.className = "vt-fc-who";
			line.textContent = who;
			wrap.appendChild(line);
		}
	}
	return { domNodes: [wrap] };
}

onMounted(() => {
	const width = window.innerWidth;
	const layout = calendarLayoutOptions(width);
	const view = initialPlanningView(width, filters.value.view);
	filters.value.view = view;
	viewName.value = view;
	const gesture = selectionGestureOptions(width);
	calendar = new Calendar(calEl.value, {
		plugins: [dayGridPlugin, timeGridPlugin, interactionPlugin],
		locales: [frLocale],
		locale: "fr",
		firstDay: 1,
		weekends: false,
		initialView: view,
		initialDate: filters.value.date || undefined,
		height: layout.height,
		expandRows: layout.expandRows,
		headerToolbar: false,
		allDayText: "Journée",
		slotDuration: "00:30:00",
		scrollTime: "07:00:00",
		nowIndicator: true,
		selectable: gesture.selectable,
		selectMirror: true,
		selectLongPressDelay: gesture.selectLongPressDelay,
		selectMinDistance: gesture.selectMinDistance,
		unselectAuto: true,
		dayMaxEvents: false,
		slotEventOverlap: false,
		eventMinHeight: 22,
		handleWindowResize: true,
		eventContent,
		eventClick(info) {
			const jsEvent = info && info.jsEvent;
			if (jsEvent && jsEvent.preventDefault) jsEvent.preventDefault();
			const event = info && info.event;
			const name = event && event.extendedProps && event.extendedProps.name;
			if (!name) return;
			if (eventClickAction(event) === "form") {
				if (props.store.openForm) props.store.openForm(name);
				return;
			}
			if (props.store.openEvent) props.store.openEvent(name, event.title || "");
		},
		dateClick: onDateClick,
		select: onSelect,
		eventDrop: persistMove,
		eventResize: persistMove,
		eventDidMount: paintEvent,
		datesSet: onDates,
	});
	calendar.render();
	refreshEvents();
	window.addEventListener("resize", onResize);
	if (typeof ResizeObserver === "function" && calEl.value) {
		const observer = new ResizeObserver(() => {
			if (calendar && typeof calendar.updateSize === "function") calendar.updateSize();
		});
		observer.observe(calEl.value.parentElement || calEl.value);
		calEl.value.__vtResizeObserver = observer;
	}
});

watch(
	() => [
		props.store.blocks,
		(filters.value.unchecked || []).join("|"),
		filters.value.mine,
		myEmployee.value && myEmployee.value.name,
		props.store.canWrite,
		mobile.value,
	],
	() => refreshEvents()
);

onUnmounted(() => {
	window.removeEventListener("resize", onResize);
	const observer = calEl.value && calEl.value.__vtResizeObserver;
	if (observer) observer.disconnect();
	if (calendar) calendar.destroy();
	calendar = null;
});
</script>

<style scoped>
.vtp {
	display: flex;
	flex-direction: column;
	gap: 8px;
	min-width: 0;
}
.vtp-toolbar {
	display: flex;
	flex-direction: column;
	gap: 8px;
	position: relative;
	z-index: 5;
}
.vtp-row {
	display: flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
}
.vtp-row-second {
	flex-wrap: wrap;
}
.vtp-nav {
	display: inline-flex;
	gap: 4px;
	flex: none;
}
.vtp-title {
	margin: 0;
	flex: 1;
	min-width: 0;
	font-size: 16px;
	font-weight: 680;
	text-align: center;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}
.vtp-icon-btn,
.vtp-today,
.vtp-mine,
.vtp-seg button {
	font: inherit;
	cursor: pointer;
	border: 1px solid var(--border-color, #d1d8dd);
	background: var(--fg-color, #fff);
	color: var(--text-color, #1f272e);
}
.vtp-icon-btn {
	width: 32px;
	height: 32px;
	border-radius: 8px;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	font-size: 18px;
	line-height: 1;
	padding: 0;
}
.vtp-icon-btn svg {
	width: 16px;
	height: 16px;
	fill: none;
	stroke: currentColor;
	stroke-width: 2;
	stroke-linecap: round;
}
.vtp-icon-btn.on,
.vtp-mine.on {
	background: #1e88e5;
	border-color: #1e88e5;
	color: #fff;
}
.vtp-today,
.vtp-mine {
	height: 32px;
	border-radius: 8px;
	padding: 0 10px;
	font-size: 13px;
	font-weight: 650;
	white-space: nowrap;
}
.vtp-mine {
	background: var(--fg-color, #fff);
}
.vtp-seg {
	display: inline-flex;
	border: 1px solid var(--border-color, #d1d8dd);
	border-radius: 8px;
	overflow: hidden;
	flex: none;
}
.vtp-seg button {
	border: 0;
	border-right: 1px solid var(--border-color, #d1d8dd);
	height: 32px;
	padding: 0 10px;
	font-size: 13px;
}
.vtp-seg button:last-child {
	border-right: 0;
}
.vtp-seg button.on {
	background: var(--control-bg, #eef2f5);
	font-weight: 700;
}
.vtp-filters {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	margin-left: auto;
}
.vtp-error {
	margin: 0;
	color: var(--red-500, #e24c4c);
	font-size: 13px;
}
.vtp-cal {
	position: relative;
	min-width: 0;
}
.vtp-cal.loading {
	opacity: 0.72;
}
.vtp-menu-backdrop,
.vtp-sheet-scrim {
	position: fixed;
	inset: 0;
	z-index: 30;
	background: transparent;
}
.vtp-sheet-scrim {
	background: rgba(12, 18, 25, 0.32);
	z-index: 40;
	display: flex;
	align-items: flex-end;
}
.vtp-sheet {
	width: 100%;
	max-height: 78vh;
	overflow: auto;
	background: var(--fg-color, #fff);
	border-radius: 16px 16px 0 0;
	padding: 8px 14px 20px;
	box-shadow: 0 -8px 30px rgba(0, 0, 0, 0.16);
}
.vtp-sheet-grip {
	width: 36px;
	height: 4px;
	border-radius: 2px;
	background: var(--border-color, #d1d8dd);
	margin: 4px auto 8px;
}
.vtp-sheet-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
}
.vtp-sheet-head h3 {
	margin: 0;
	font-size: 16px;
}
.vtp :deep(.vt-cal-emp-filter.inline .vt-cal-emp-filter__menu),
.vtp :deep(.vt-cal-emp-filter__menu.inline) {
	position: static;
	box-shadow: none;
	border: 0;
	max-height: none;
	padding: 0;
	width: 100%;
}
.vtp :deep(.fc-event) {
	cursor: pointer;
	overflow: hidden;
}
.vtp :deep(.vt-fc-body) {
	padding: 1px 4px 2px;
	line-height: 1.15;
	overflow: hidden;
}
.vtp :deep(.vt-fc-time) {
	font-size: 10px;
	font-weight: 700;
}
.vtp :deep(.vt-fc-title),
.vtp :deep(.vt-fc-who) {
	font-size: 11px;
	font-weight: 650;
	white-space: normal;
	overflow: hidden;
}
.vtp :deep(.vt-fc-group),
.vtp :deep(.vt-fc-group .vt-fc-time),
.vtp :deep(.vt-fc-group .vt-fc-title),
.vtp :deep(.vt-fc-group .vt-fc-who) {
	color: #fff;
	text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8);
}
@media (max-width: 768px) {
	.vtp-row {
		gap: 6px;
	}
	.vtp-title {
		flex: 1;
		min-width: 6.5rem;
		font-size: 14px;
		text-align: center;
	}
	.vtp-today {
		padding: 0 8px;
		font-size: 12px;
	}
	.vtp-row-second {
		display: flex;
	}
	.vtp-mine {
		padding: 0 8px;
		font-size: 12px;
	}
	.vtp-seg {
		flex: 1;
	}
	.vtp-seg button {
		flex: 1;
		padding: 0 4px;
	}
	.vtp :deep(.fc .fc-scroller),
	.vtp :deep(.fc .fc-scroller-harness),
	.vtp :deep(.fc .fc-view-harness) {
		overflow: visible !important;
		height: auto !important;
	}
	.vtp :deep(.fc-timegrid-event-harness) {
		overflow: hidden;
	}
}
</style>
