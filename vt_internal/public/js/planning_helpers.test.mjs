import assert from "node:assert/strict";
import test from "node:test";
import {
  armLegacyCalendar,
  calendarRedirectTarget,
  consumeLegacyBypass,
  isCalendarHref,
  isEventCalendarDeskRoute,
  isPlanningRoute,
  LEGACY_CALENDAR_KEY,
  planningHref,
  readLegacyBypass,
} from "./planning/redirect.js";
import {
  employeeFilterLabel,
  fitStackedTimeGrid,
  formatFrappeDateTime,
  initialPlanningView,
  loadPlanningState,
  newEventOptions,
  paintBlockColor,
  savePlanningState,
  slotBounds,
  soleEmployee,
  textColorForHex,
  toCalendarEvent,
  visibleBlocks,
} from "./planning/helpers.js";

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = String(value);
    },
    removeItem: (key) => {
      delete data[key];
    },
    data,
  };
}

test("la vue par défaut est le jour sur mobile et la semaine sur desktop", () => {
  assert.equal(initialPlanningView(390, ""), "timeGridDay");
  assert.equal(initialPlanningView(1280, ""), "timeGridWeek");
  assert.equal(initialPlanningView(390, "dayGridMonth"), "dayGridMonth");
  assert.equal(initialPlanningView(1280, "nope"), "timeGridWeek");
});

test("les filtres sont mémorisés par utilisateur", () => {
  const storage = memoryStorage();
  assert.equal(
    savePlanningState(storage, "alice@vt.test", {
      view: "timeGridDay",
      company: "Verre & Transparence",
      unchecked: ["EMP-2"],
      statuses: ["Open", "Cancelled"],
      date: "2026-12-02",
    }),
    true
  );
  const alice = loadPlanningState(storage, "alice@vt.test");
  assert.equal(alice.view, "timeGridDay");
  assert.equal(alice.company, "Verre & Transparence");
  assert.deepEqual(alice.unchecked, ["EMP-2"]);
  assert.deepEqual(alice.statuses, ["Open", "Cancelled"]);
  assert.equal(alice.date, "2026-12-02");
  const bob = loadPlanningState(storage, "bob@vt.test");
  assert.equal(bob.view, "");
  assert.deepEqual(bob.statuses, ["Open", "Completed", "Closed"]);
  assert.equal(
    loadPlanningState(
      memoryStorage({ "vt-planning:alice@vt.test": "{" }),
      "alice@vt.test"
    ).company,
    ""
  );
});

test("la couleur employé reste un aplat lisible", () => {
  const yellow = paintBlockColor("#FFEE00");
  assert.equal(yellow.backgroundColor, "#ffee00");
  assert.equal(yellow.textColor, "#1f1f1f");
  assert.equal(textColorForHex("#0b3d91"), "#ffffff");
  const event = toCalendarEvent(
    {
      id: "EV03627::2026-12-02 09:00:00::EMP-1",
      name: "EV03627",
      title: "Pose vitrage",
      start: "2026-12-02T09:00:00",
      end: "2026-12-02T11:00:00",
      color: "#e53935",
      employee: "EMP-1",
      employee_name: "Alice Martin",
      repeat: false,
    },
    { canWrite: true }
  );
  assert.equal(event.backgroundColor, "#e53935");
  assert.equal(event.textColor, "#ffffff");
  assert.equal(event.extendedProps.name, "EV03627");
  assert.equal(event.editable, true);
  const repeat = toCalendarEvent(
    {
      ...event,
      repeat: true,
      color: "#e53935",
      name: "EV-REP",
      employee: "EMP-1",
    },
    { canWrite: true }
  );
  assert.equal(repeat.editable, false);
});

test("le filtre employés masque les blocs et ne préremplit que s'il en reste un", () => {
  const blocks = [
    { employee: "EMP-1", title: "A" },
    { employee: "EMP-2", title: "B" },
    { employee: "", title: "C" },
  ];
  assert.equal(visibleBlocks(blocks, ["EMP-2"]).length, 2);
  assert.equal(soleEmployee([{ name: "EMP-1" }, { name: "EMP-2" }], []), "");
  assert.equal(
    soleEmployee([{ name: "EMP-1" }, { name: "EMP-2" }], ["EMP-2"]),
    "EMP-1"
  );
  assert.equal(
    employeeFilterLabel(
      [
        { name: "EMP-1", employee_name: "Alice" },
        { name: "EMP-2", employee_name: "Bruno" },
      ],
      []
    ),
    "Tous"
  );
  assert.equal(
    employeeFilterLabel(
      [
        { name: "EMP-1", employee_name: "Alice" },
        { name: "EMP-2", employee_name: "Bruno" },
      ],
      ["EMP-1", "EMP-2"]
    ),
    "Aucun"
  );
  assert.match(
    employeeFilterLabel(
      [{ name: "EMP-1" }, { name: "EMP-2" }, { name: "EMP-3" }],
      ["EMP-3"]
    ),
    /2 pers/
  );
});

test("un créneau vide préremplit les dates et l'employé filtré", () => {
  const start = new Date(2026, 11, 2, 9, 0, 0);
  const end = new Date(2026, 11, 2, 11, 0, 0);
  assert.equal(formatFrappeDateTime(start), "2026-12-02 09:00:00");
  const opts = newEventOptions({
    start,
    end,
    allDay: false,
    company: "Verre & Transparence",
    employee: "EMP-1",
  });
  assert.equal(opts.starts_on, "2026-12-02 09:00:00");
  assert.equal(opts.ends_on, "2026-12-02 11:00:00");
  assert.equal(opts.all_day, 0);
  assert.equal(opts.custom_company, "Verre & Transparence");
  assert.equal(opts.custom_employé, "EMP-1");
  const day = newEventOptions({ start, end, allDay: true });
  assert.equal(day.starts_on, "2026-12-02");
  assert.equal(day.custom_employé, undefined);
});

test("la grille couvre au moins 7h-19h et s'étend si un bloc sort de cette plage", () => {
  assert.deepEqual(
    slotBounds([{ start: "2026-12-02T09:00:00", end: "2026-12-02T11:00:00" }]),
    {
      slotMinTime: "07:00:00",
      slotMaxTime: "19:00:00",
    }
  );
  assert.equal(
    slotBounds([{ start: "2026-12-02T05:15:00", end: "2026-12-02T06:00:00" }])
      .slotMinTime,
    "05:00:00"
  );
  assert.equal(
    slotBounds([{ start: "2026-12-02T20:00:00", end: "2026-12-02T21:30:00" }])
      .slotMaxTime,
    "22:00:00"
  );
});

test("sur mobile les blocs du même créneau sont empilés sans être coupés", () => {
  function harness(top, left) {
    return {
      style: {
        left: `${left}%`,
        right: "0px",
        top: `${top}px`,
        bottom: "-40px",
        overflow: "hidden",
      },
      parentElement: { getBoundingClientRect: () => ({ top: 0 }) },
      getBoundingClientRect: () => ({
        top,
        bottom: top + 40,
        left,
        right: left + 20,
      }),
    };
  }
  const same = [
    harness(80, 0),
    harness(80, 20),
    harness(80, 40),
    harness(80, 60),
    harness(80, 80),
  ];
  const col = {
    style: {},
    querySelectorAll: (sel) =>
      sel === ".fc-timegrid-event-harness" ? same : [],
  };
  const body = {
    style: {},
    classList: { contains: (name) => name === "fc-timegrid-body" },
  };
  const root = {
    querySelectorAll(sel) {
      if (sel === ".fc-timegrid-col-events") return [col];
      if (sel.includes(".fc-scroller")) return [body];
      return [];
    },
  };
  assert.equal(fitStackedTimeGrid(root, 390), 5);
  same.forEach((item) => {
    assert.equal(item.style.left, "0px");
    assert.equal(item.style.width, "100%");
    assert.ok(parseFloat(item.style.height) >= 54);
    assert.equal(item.style.overflow, "visible");
  });
  const bottoms = same.map(
    (item) => parseFloat(item.style.top) + parseFloat(item.style.height)
  );
  assert.ok(parseFloat(col.style.minHeight) >= Math.max(...bottoms));
  assert.equal(col.style.overflow, "visible");
  assert.equal(body.style.overflow, "visible");
  assert.equal(fitStackedTimeGrid(root, 1280), 0);
});

test("la route calendrier Event part vers Planning, l'ancien reste sur demande", () => {
  assert.equal(
    isEventCalendarDeskRoute([
      "v-and-t",
      "event",
      "view",
      "calendar",
      "default",
    ]),
    true
  );
  assert.equal(isEventCalendarDeskRoute(["List", "Event", "Calendar"]), true);
  assert.equal(
    isEventCalendarDeskRoute(["List", "Event", "Calendar", "default"]),
    true
  );
  assert.equal(isEventCalendarDeskRoute(["planning"]), false);
  assert.equal(isEventCalendarDeskRoute(["planning-chantiers"]), false);
  assert.equal(isEventCalendarDeskRoute(["Form", "Event", "EV03627"]), false);
  assert.equal(isPlanningRoute(["desk", "planning"]), true);
  assert.equal(isPlanningRoute(["planning-chantiers"]), false);
  assert.equal(
    calendarRedirectTarget(["v-and-t", "event", "view", "calendar", "default"]),
    "planning"
  );
  assert.equal(
    calendarRedirectTarget(["List", "Event", "Calendar"], { legacy: true }),
    null
  );
  assert.equal(calendarRedirectTarget(["planning"]), null);
  assert.equal(
    isCalendarHref("/desk/v-and-t/event/view/calendar/default"),
    true
  );
  assert.equal(isCalendarHref("/app/event/view/calendar"), true);
  assert.equal(isCalendarHref("/desk/event/EV03627"), false);
  assert.equal(isCalendarHref("/desk/planning"), false);
  assert.equal(
    planningHref("/desk/v-and-t/event/view/calendar/default"),
    "/desk/planning"
  );
  assert.equal(planningHref("/app/event"), "/app/planning");
  const storage = memoryStorage();
  armLegacyCalendar(storage);
  assert.equal(readLegacyBypass(storage, ""), true);
  assert.equal(consumeLegacyBypass(storage), true);
  assert.equal(storage.getItem(LEGACY_CALENDAR_KEY), null);
  assert.equal(readLegacyBypass(memoryStorage(), "?legacy=1"), true);
});
