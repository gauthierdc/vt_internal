<template>
	<div class="vtp" :class="{ mobile }">
		<div class="vtp-bar">
			<div class="vt-cal-emp-filter" data-vt-cal-emp-filter="1">
				<button
					type="button"
					class="vt-cal-emp-filter__btn"
					:aria-expanded="menuOpen ? 'true' : 'false'"
					aria-haspopup="true"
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
					<div class="vt-cal-emp-filter__list" role="group" :aria-label="__('Employés')">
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

			<div class="vtp-statuses" role="group" :aria-label="__('Statut')">
				<label
					v-for="status in statusValues"
					:key="status"
					class="vtp-status"
					:class="{ on: statusOn(status) }"
				>
					<input
						type="checkbox"
						:checked="statusOn(status)"
						@change="toggleStatus(status)"
					/>
					{{ statusLabel(status) }}
				</label>
			</div>

			<button type="button" class="vtp-legacy" @click="openLegacy">
				{{ __("Ancien calendrier") }}
			</button>
		</div>

		<p v-if="error" class="vtp-error">{{ error }}</p>
		<div class="vtp-cal" :class="{ loading }">
			<div ref="calEl"></div>
		</div>
		<div v-if="menuOpen" class="vtp-menu-backdrop" @click="menuOpen = false"></div>
	</div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import {
	Calendar,
	dayGridPlugin,
	frLocale,
	interactionPlugin,
	timeGridPlugin,
} from "../lib/fullcalendar.js";
import DropSelect from "../planning_chantiers/DropSelect.vue";
import { calendarLayoutOptions } from "../event_calendar_employees.js";
import {
	PLANNING_MOBILE_MAX_PX,
	STATUS_LABELS,
	STATUS_VALUES,
	employeeFilterLabel,
	fitStackedTimeGrid,
	initialPlanningView,
	newEventOptions,
	slotBounds,
	soleEmployee,
	toCalendarEvent,
	visibleBlocks,
} from "./helpers.js";

const props = defineProps({ store: { type: Object, required: true } });

const calEl = ref(null);
const menuOpen = ref(false);
const mobile = ref(typeof window !== "undefined" && window.innerWidth < PLANNING_MOBILE_MAX_PX);
let calendar = null;
let creating = false;
let rangeKey = "";

const filters = computed(() => props.store.filters);
const employees = computed(() => props.store.employees || []);
const loading = computed(() => props.store.loading);
const error = computed(() => props.store.error);
const statusValues = STATUS_VALUES;
const companyOptions = computed(() =>
	(props.store.companies || []).map((name) => ({ value: name, label: name }))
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
	props.store.persist();
	refreshEvents();
}

function selectAll(on) {
	filters.value.unchecked = on ? [] : employees.value.map((row) => row.name || "");
	menuOpen.value = true;
	props.store.persist();
	refreshEvents();
}

function statusOn(status) {
	return (filters.value.statuses || []).includes(status);
}

function statusLabel(status) {
	const label = STATUS_LABELS[status] || status;
	return typeof __ === "function" ? __(label) : label;
}

function toggleStatus(status) {
	const list = (filters.value.statuses || []).slice();
	const index = list.indexOf(status);
	if (index === -1) list.push(status);
	else if (list.length > 1) list.splice(index, 1);
	filters.value.statuses = list;
	props.store.persist();
	if (props.store.rangeStart) props.store.reload(props.store.rangeStart, props.store.rangeEnd);
}

function setCompany(value) {
	filters.value.company = value || "";
	props.store.persist();
	if (props.store.rangeStart) props.store.reload(props.store.rangeStart, props.store.rangeEnd);
}

function openLegacy() {
	if (props.store.openLegacy) props.store.openLegacy();
}

function scheduleFit() {
	const run = () => fitStackedTimeGrid(calEl.value, window.innerWidth);
	if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
	else run();
}

function refreshEvents() {
	if (!calendar) return;
	const bounds = slotBounds(props.store.blocks);
	calendar.setOption("slotMinTime", bounds.slotMinTime);
	calendar.setOption("slotMaxTime", bounds.slotMaxTime);
	const visible = visibleBlocks(props.store.blocks, filters.value.unchecked);
	calendar.batchRendering(() => {
		calendar.removeAllEvents();
		visible.forEach((block) => {
			const event = toCalendarEvent(block, { canWrite: props.store.canWrite });
			if (event) calendar.addEvent(event);
		});
	});
	scheduleFit();
}

function openNew(info) {
	if (!info || creating) return;
	creating = true;
	setTimeout(() => {
		creating = false;
	}, 400);
	const employee = soleEmployee(employees.value, filters.value.unchecked);
	const opts = newEventOptions({
		start: info.start,
		end: info.end || new Date(info.start.getTime() + 30 * 60 * 1000),
		allDay: Boolean(info.allDay),
		company: filters.value.company,
		employee,
	});
	if (calendar) calendar.unselect();
	if (props.store.createEvent) props.store.createEvent(opts);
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
	if (view) filters.value.view = view;
	if (info.view && info.view.currentStart) filters.value.date = ymd(info.view.currentStart);
	props.store.persist();
	const start = ymd(info.start);
	const end = ymd(info.end);
	const key = `${start}|${end}|${filters.value.company || ""}|${(
		filters.value.statuses || []
	).join(",")}`;
	props.store.rangeStart = start;
	props.store.rangeEnd = end;
	if (key === rangeKey) return;
	rangeKey = key;
	props.store.reload(start, end);
}

function onResize() {
	mobile.value = window.innerWidth < PLANNING_MOBILE_MAX_PX;
	if (!calendar) return;
	const layout = calendarLayoutOptions(window.innerWidth);
	calendar.setOption("height", layout.height);
	calendar.setOption("expandRows", layout.expandRows);
	scheduleFit();
}

function paintEvent(info) {
	if (!info || !info.el || !info.el.style) return;
	const name = info.event && info.event.extendedProps && info.event.extendedProps.name;
	if (name && info.el.dataset) info.el.dataset.eventName = name;
	const bg = info.event && info.event.backgroundColor;
	if (!bg) return;
	info.el.style.setProperty("background-color", bg, "important");
	info.el.style.setProperty("border-color", info.event.borderColor || bg, "important");
	if (info.event.textColor)
		info.el.style.setProperty("color", info.event.textColor, "important");
}

function eventContent(arg) {
	const wrap = document.createElement("div");
	wrap.className = "vt-fc-body";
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
	const who = arg.event && arg.event.extendedProps && arg.event.extendedProps.employee_name;
	if (who) {
		const line = document.createElement("div");
		line.className = "vt-fc-who";
		line.textContent = who;
		wrap.appendChild(line);
	}
	return { domNodes: [wrap] };
}

onMounted(() => {
	const width = window.innerWidth;
	const layout = calendarLayoutOptions(width);
	const view = initialPlanningView(width, filters.value.view);
	filters.value.view = view;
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
		headerToolbar: {
			left: "prev,next today",
			center: "title",
			right: "dayGridMonth,timeGridWeek,timeGridDay",
		},
		buttonText: {
			today: "Aujourd'hui",
			month: "Mois",
			week: "Semaine",
			day: "Jour",
		},
		allDayText: "Journée",
		slotDuration: "00:30:00",
		scrollTime: "07:00:00",
		nowIndicator: true,
		selectable: true,
		selectMirror: true,
		unselectAuto: true,
		dayMaxEvents: false,
		slotEventOverlap: false,
		eventMinHeight: 54,
		handleWindowResize: true,
		eventContent,
		eventClick(info) {
			const jsEvent = info && info.jsEvent;
			if (jsEvent && jsEvent.preventDefault) jsEvent.preventDefault();
			const event = info && info.event;
			const name = event && event.extendedProps && event.extendedProps.name;
			if (name && props.store.openEvent) props.store.openEvent(name, event.title || "");
		},
		select: openNew,
		eventDrop: persistMove,
		eventResize: persistMove,
		eventDidMount: paintEvent,
		eventsSet: scheduleFit,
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
	() => [props.store.blocks, (filters.value.unchecked || []).join("|"), props.store.canWrite],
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
.vtp-bar {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	position: relative;
	z-index: 5;
}
.vtp-statuses {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
}
.vtp-status {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 4px 8px;
	border: 1px solid var(--border-color, #e2e6ea);
	border-radius: 999px;
	font-size: 12px;
	color: var(--text-muted, #6c7680);
	background: var(--fg-color, #fff);
	cursor: pointer;
}
.vtp-status.on {
	color: var(--text-color, #1f272e);
	border-color: #1e88e5;
	font-weight: 600;
}
.vtp-status input {
	margin: 0;
	accent-color: #1e88e5;
}
.vtp-legacy {
	margin-left: auto;
	border: 0;
	background: none;
	color: var(--text-muted, #6c7680);
	font-size: 12px;
	text-decoration: underline;
	text-underline-offset: 2px;
	cursor: pointer;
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
.vtp-menu-backdrop {
	position: fixed;
	inset: 0;
	z-index: 4;
}
.vt-cal-emp-filter {
	position: relative;
	z-index: 6;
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
}
.vtp :deep(.vt-fc-who) {
	font-weight: 560;
	opacity: 0.92;
}
.vtp :deep(.fc-event) {
	cursor: pointer;
	overflow: hidden;
}
.vtp :deep(.fc .fc-toolbar-title) {
	font-size: 1.15rem;
}
@media (max-width: 768px) {
	.vtp-legacy {
		margin-left: 0;
	}
	.vt-cal-emp-filter {
		width: 100%;
	}
	.vtp :deep(.fc .fc-header-toolbar) {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 8px;
	}
	.vtp :deep(.fc .fc-toolbar-chunk) {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 4px;
	}
	.vtp :deep(.fc .fc-toolbar-title) {
		font-size: 1.05rem;
		text-align: center;
	}
	.vtp :deep(.fc .fc-timegrid-event .vt-fc-title),
	.vtp :deep(.fc .fc-timegrid-event .vt-fc-time),
	.vtp :deep(.fc .fc-timegrid-event .vt-fc-who) {
		font-size: 12px;
		line-height: 1.2;
	}
	.vtp :deep(.fc .fc-scroller),
	.vtp :deep(.fc .fc-scroller-harness),
	.vtp :deep(.fc .fc-view-harness) {
		overflow: visible !important;
		height: auto !important;
	}
}
</style>
