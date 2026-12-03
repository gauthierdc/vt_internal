import assert from "node:assert/strict";
import test from "node:test";
import {
  applyRouterHook,
  armLegacyCalendar,
  calendarRedirectTarget,
  consumeLegacyBypass,
  dispatchDeskRoute,
  eventListHref,
  isCalendarHref,
  isEventCalendarDeskRoute,
  isEventHomeHref,
  isEventListPath,
  isPlanningRoute,
  LEGACY_CALENDAR_KEY,
  isPlanningLocation,
  planDeskNavigation,
  PLANNING_CANONICAL_PATH,
  planningHref,
  requestsExplicitList,
  readLegacyBypass,
  shouldRedirectCalendarLocation,
} from "./planning/redirect.js";
import {
  employeeFilterLabel,
  formatFrappeDateTime,
  GROUPED_FALLBACK_COLOR,
  GROUP_SAME_SLOT_BLOCKS,
  blocksForDisplay,
  creationFromPointer,
  employeeForNewEvent,
  eventClickAction,
  groupSameSlotBlocks,
  initialPlanningView,
  selectionGestureOptions,
  stripeBackground,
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
      mine: true,
      statuses: ["Cancelled"],
      date: "2026-12-02",
    }),
    true
  );
  const raw = JSON.parse(storage.data["vt-planning:alice@vt.test"]);
  assert.equal(raw.statuses, undefined);
  const alice = loadPlanningState(storage, "alice@vt.test");
  assert.equal(alice.view, "timeGridDay");
  assert.equal(alice.company, "Verre & Transparence");
  assert.deepEqual(alice.unchecked, ["EMP-2"]);
  assert.equal(alice.mine, true);
  assert.equal(alice.statuses, undefined);
  assert.equal(alice.date, "2026-12-02");
  const bob = loadPlanningState(storage, "bob@vt.test");
  assert.equal(bob.view, "");
  assert.equal(bob.mine, false);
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

test("sans fiche ni visite le clic ouvre la fiche Event, sinon le drawer", () => {
  assert.equal(eventClickAction({ fdt: false, vt: false }), "form");
  assert.equal(eventClickAction({}), "form");
  assert.equal(eventClickAction({ fdt: true, vt: false }), "drawer");
  assert.equal(eventClickAction({ fdt: false, vt: true }), "drawer");
  const bare = toCalendarEvent({
    name: "EV-BARE",
    title: "Note",
    start: "2026-12-02T09:00:00",
  });
  assert.equal(eventClickAction(bare), "form");
  const linked = toCalendarEvent({
    name: "EV03627",
    title: "Pose",
    start: "2026-12-02T09:00:00",
    fdt: true,
  });
  assert.equal(eventClickAction(linked), "drawer");
  assert.equal(linked.extendedProps.fdt, true);
  const pair = groupSameSlotBlocks([
    {
      name: "EV-1",
      start: "2026-12-02T09:00:00",
      end: "2026-12-02T10:00:00",
      employee: "A",
      vt: true,
    },
    {
      name: "EV-1",
      start: "2026-12-02T09:00:00",
      end: "2026-12-02T10:00:00",
      employee: "B",
      vt: true,
    },
  ])[0];
  assert.equal(eventClickAction(toCalendarEvent(pair)), "drawer");
});

test("Mon calendrier ne garde que l'employé lié, le filtre précédent revient ensuite", () => {
  const blocks = [
    { employee: "EMP-1", title: "A" },
    { employee: "EMP-2", title: "B" },
  ];
  assert.equal(
    visibleBlocks(blocks, ["EMP-2"], { mine: true, myEmployee: "EMP-1" })[0]
      .title,
    "A"
  );
  assert.equal(
    visibleBlocks(blocks, ["EMP-2"], { mine: false, myEmployee: "EMP-1" })
      .length,
    1
  );
  assert.equal(
    visibleBlocks(blocks, [], { mine: true, myEmployee: "" }).length,
    2
  );
});

test("B est le défaut : un bloc rayé par événement, A reste le repli", () => {
  assert.equal(GROUP_SAME_SLOT_BLOCKS, true);
  const morning = [
    {
      name: "EV-AM",
      title: "Pose",
      start: "2026-12-02T08:30:00",
      end: "2026-12-02T12:00:00",
      employee: "EMP-1",
      employee_name: "Alice",
      color: "#e53935",
    },
    {
      name: "EV-AM",
      title: "Pose",
      start: "2026-12-02T08:30:00",
      end: "2026-12-02T12:00:00",
      employee: "EMP-2",
      employee_name: "Bruno",
      color: "#1e88e5",
    },
  ];
  const shown = blocksForDisplay(morning);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].grouped, true);
  const alone = blocksForDisplay(morning, { group: false });
  assert.equal(alone.length, 2);
  const solid = alone.map((block) => toCalendarEvent(block));
  assert.equal(solid[0].backgroundColor, "#e53935");
  assert.equal(solid[1].backgroundColor, "#1e88e5");
  assert.equal(solid[0].extendedProps.stripe || "", "");
  const striped = toCalendarEvent(shown[0]);
  assert.equal(striped.extendedProps.grouped, true);
  assert.equal(striped.extendedProps.people.length, 2);
  assert.match(
    striped.extendedProps.stripe,
    /#e53935 0\.0000% 50\.0000%, #1e88e5 50\.0000% 100\.0000%/
  );
  assert.notEqual(String(striped.backgroundColor).toLowerCase(), "#ffffff");
  assert.equal(striped.textColor, "#ffffff");
  assert.equal(striped.start, "2026-12-02T08:30:00");
  assert.equal(striped.end, "2026-12-02T12:00:00");
  assert.equal(stripeBackground([""]), GROUPED_FALLBACK_COLOR);
  assert.notEqual(GROUPED_FALLBACK_COLOR.toLowerCase(), "#ffffff");
});

test("un tap mobile crée une heure, un glisser garde l'intervalle, la journée est toute la journée", () => {
  assert.equal(selectionGestureOptions(390).selectLongPressDelay, 300);
  assert.equal(selectionGestureOptions(390).selectable, true);
  assert.equal(selectionGestureOptions(390).tapCreatesHour, true);
  assert.equal(selectionGestureOptions(1280).selectMinDistance, 0);
  const start = new Date(2026, 11, 2, 8, 30, 0);
  const tap = creationFromPointer({
    start,
    tap: true,
    employee: "EMP-1",
    company: "Verre & Transparence",
  });
  assert.equal(tap.starts_on, "2026-12-02 08:30:00");
  assert.equal(tap.ends_on, "2026-12-02 09:30:00");
  assert.equal(tap.all_day, 0);
  assert.equal(tap.custom_employé, "EMP-1");
  const drag = creationFromPointer({
    start,
    end: new Date(2026, 11, 2, 12, 0, 0),
    tap: false,
  });
  assert.equal(drag.ends_on, "2026-12-02 12:00:00");
  const day = creationFromPointer({ start, allDay: true, tap: true });
  assert.equal(day.all_day, 1);
  assert.equal(day.starts_on, "2026-12-02");
  assert.equal(day.ends_on, "2026-12-03");
  assert.equal(
    employeeForNewEvent({
      mine: true,
      myEmployee: "EMP-9",
      rows: [{ name: "EMP-1" }],
      unchecked: [],
    }),
    "EMP-9"
  );
  assert.equal(
    employeeForNewEvent({
      mine: false,
      myEmployee: "EMP-9",
      rows: [{ name: "EMP-1" }, { name: "EMP-2" }],
      unchecked: ["EMP-2"],
    }),
    "EMP-1"
  );
  assert.equal(
    employeeForNewEvent({
      mine: false,
      rows: [{ name: "EMP-1" }, { name: "EMP-2" }],
      unchecked: [],
    }),
    ""
  );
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
  assert.equal(planningHref("/desk/v-and-t/event/view/calendar/default"), PLANNING_CANONICAL_PATH);
  assert.equal(planningHref("/app/event"), PLANNING_CANONICAL_PATH);
  assert.equal(PLANNING_CANONICAL_PATH, "/desk/vt-internal/planning");
  [
    ["/desk/event/view/calendar", ""],
    ["/desk/event/view/calendar", "?foo=1"],
    ["/desk/event/view/calendar/default", "?start=2026-12-02"],
    ["/app/event/view/calendar", ""],
    ["/app/event/view/calendar", "?x=1"],
    ["/app/event/view/calendar/default", ""],
    ["/desk/v-and-t/event/view/calendar/default", "?from=sidebar"],
  ].forEach(([pathname, search]) => {
    assert.equal(
      shouldRedirectCalendarLocation(pathname, search),
      "planning",
      pathname + search
    );
    assert.equal(isCalendarHref(`${pathname}${search}`), true);
  });
  assert.equal(shouldRedirectCalendarLocation("/desk/event/EV03627", ""), null);
  assert.equal(shouldRedirectCalendarLocation("/desk/planning", ""), null);
  assert.equal(
    shouldRedirectCalendarLocation("/desk/event/view/calendar", "?legacy=1", {
      legacy: true,
    }),
    null
  );
  assert.equal(
    calendarRedirectTarget(["event", "view", "calendar"]),
    "planning"
  );
  assert.equal(
    calendarRedirectTarget(["event", "view", "calendar", "default"]),
    "planning"
  );
  assert.equal(
    calendarRedirectTarget(["/desk/event/view/calendar?foo=1"]),
    "planning"
  );
  assert.equal(isEventCalendarDeskRoute("event/view/calendar?start=1"), true);
  const storage = memoryStorage();
  armLegacyCalendar(storage);
  assert.equal(readLegacyBypass(storage, ""), true);
  assert.equal(consumeLegacyBypass(storage), true);
  assert.equal(storage.getItem(LEGACY_CALENDAR_KEY), null);
  assert.equal(readLegacyBypass(memoryStorage(), "?legacy=1"), true);
});

test("chaque entrée vers l'ancien calendrier ouvre Planning, la liste reste", () => {
  const planning = [
    { pathname: "/app/event/view/calendar" },
    { pathname: "/app/event/view/calendar/default" },
    { pathname: "/app/event/view/calendar/default", search: "?start=2026-12-02" },
    { pathname: "/desk/event/view/calendar" },
    { pathname: "/desk/vt-internal/event/view/calendar" },
    { pathname: "/app/v-and-t/event/view/calendar/default" },
    { href: "/app/event/view/calendar" },
    { href: "/app/event", defaultView: "Calendar" },
    { route: ["List", "Event", "Calendar"] },
    { route: ["List", "Event", "Calendar", "default"] },
    { route: ["Calendar", "Event"] },
    { route: ["v-and-t", "event", "view", "calendar", "default"] },
    { pathname: "/app/event", defaultView: "Calendar" },
    { pathname: "/app/event/", defaultView: "calendar" },
    { href: "/app/event", defaultView: "List" },
    { href: "/app/event", defaultView: "" },
    { pathname: "/app/event", defaultView: "List" },
    { pathname: "/app/event", defaultView: "" },
    { pathname: "/desk/event", defaultView: "List" },
    { pathname: "/app/event", search: "?reset_filters=1", defaultView: "List" },
    { route: ["List", "Event"], defaultView: "List" },
    { route: ["List", "Event"], defaultView: "" },
    // Frappe a déjà résolu /app/event vers la liste : c'est encore l'accueil.
    { pathname: "/app/event", route: ["List", "Event", "List"], defaultView: "List" },
    { pathname: "/app/event", search: "?view=calendar", defaultView: "List" },
    { pathname: "/app/event", route: ["List", "Event", "Calendar"], defaultView: "" },
    // get_route() encore sur Planning ne doit pas bloquer le retour calendrier.
    { pathname: "/app/event/view/calendar", route: ["planning"], defaultView: "List" },
  ];
  planning.forEach((spec) => {
    assert.equal(planDeskNavigation(spec), "planning", JSON.stringify(spec));
  });

  const stay = [
    { pathname: "/app/event/view/list" },
    { pathname: "/app/event/view/list", search: "?status=Open", defaultView: "Calendar" },
    { pathname: "/desk/event/view/list", route: ["List", "Event", "Calendar"] },
    { href: "/app/event/view/list", defaultView: "Calendar" },
    { pathname: "/app/event/view/list", route: ["Form", "Event", "EV03627"], defaultView: "List" },
    { pathname: "/app/event/EV03627", defaultView: "Calendar" },
    { route: ["Form", "Event", "EV03627"], defaultView: "Calendar" },
    { pathname: "/app/planning", route: ["List", "Event", "Calendar"] },
    { pathname: "/desk/vt-internal/planning" },
    { route: ["planning"] },
    { href: "/app/event/view/calendar", legacy: true },
    { pathname: "/app/event", defaultView: "Calendar", legacy: true },
  ];
  stay.forEach((spec) => {
    assert.equal(planDeskNavigation(spec), "stay", JSON.stringify(spec));
  });

  const lists = [
    { pathname: "/app/event", search: "?view=list" },
    { pathname: "/desk/event", search: "?view=list" },
    { pathname: "/desk/v-and-t/event", search: "?view=list" },
    { pathname: "/desk/v-and-t/event/view/calendar/default", search: "?view=list" },
    { pathname: "/desk/event/view/calendar/default", routeOptions: { view: "list" } },
    { pathname: "/desk/planning", search: "?view=list" },
    { route: ["List", "Event", "List"] },
    { route: ["list", "Event", "list"] },
  ];
  lists.forEach((spec) => {
    assert.equal(planDeskNavigation(spec), "list", JSON.stringify(spec));
  });
  assert.equal(eventListHref("/app/event"), "/desk/event/view/list");
  assert.equal(eventListHref("/desk/v-and-t/event"), "/desk/v-and-t/event/view/list");
  assert.equal(
    eventListHref("/desk/v-and-t/event/view/calendar/default"),
    "/desk/v-and-t/event/view/list"
  );
  assert.equal(isEventListPath("/desk/v-and-t/event/view/list"), true);
  assert.equal(isEventListPath("/desk/v-and-t/event/view/calendar/default"), false);
});

test("le routeur peint toujours la page, même quand l'adresse part vers Planning", () => {
  const paint = (next) => (next.pathname.endsWith("/planning") ? "Planning" : "Liste");
  const cases = [
    ["/app/event", "Calendar", PLANNING_CANONICAL_PATH, "Planning"],
    ["/app/event/view/calendar", "List", PLANNING_CANONICAL_PATH, "Planning"],
    ["/app/event/view/calendar/default", "List", PLANNING_CANONICAL_PATH, "Planning"],
    ["/desk/event/view/calendar", "List", PLANNING_CANONICAL_PATH, "Planning"],
    ["/app/event/view/list", "Calendar", "/app/event/view/list", "Liste"],
    ["/app/event", "List", PLANNING_CANONICAL_PATH, "Planning"],
    ["/app/event", "", PLANNING_CANONICAL_PATH, "Planning"],
  ];
  cases.forEach(([pathname, defaultView, expectedPath, expectedPaint]) => {
    let painted = "";
    const result = applyRouterHook({ pathname, defaultView }, (next) => {
      painted = paint(next);
      return painted;
    });
    assert.equal(result.pathname, expectedPath, pathname);
    assert.equal(painted, expectedPaint, pathname);
    assert.notEqual(painted, "", pathname);
    const again = applyRouterHook(
      { pathname: result.pathname, defaultView },
      (next) => paint(next)
    );
    assert.equal(again.pathname, expectedPath);
  });

  // L'ancien hook retournait avant le rendu : la page, déjà vidée, restait blanche.
  let painted = "vide";
  const abortingHook = (location, originalRoute) => {
    if (planDeskNavigation(location) === "planning") return;
    return originalRoute(location);
  };
  abortingHook({ pathname: "/app/event/view/calendar", defaultView: "List" }, () => {
    painted = "Planning";
  });
  assert.equal(painted, "vide");

  let desk = "Chantier";
  dispatchDeskRoute(
    { pathname: "/app/event", defaultView: "Calendar" },
    (next) => {
      desk = next.pathname;
    }
  );
  assert.equal(desk, PLANNING_CANONICAL_PATH);
});

test("le fil d'Ariane Événement ouvre Planning, même si la dernière vue est la liste", () => {
  // breadcrumbs.set_list_breadcrumb : <a href="/app/event">Événement</a>
  // puis ListView.load_last_view fait set_route("list", "Event", last_view)
  // seulement si la route n'a pas de vue. On intercepte l'accueil avant.
  ["Calendar", "List", ""].forEach((last) => {
    assert.equal(
      planDeskNavigation({ href: "/app/event", defaultView: last }),
      "planning",
      last || "vide"
    );
    assert.equal(isEventHomeHref("/app/event"), true);
    assert.equal(
      planDeskNavigation({ route: ["List", "Event"], defaultView: last }),
      "planning"
    );
    assert.equal(
      dispatchDeskRoute(
        {
          pathname: "/app/event/EV-2026-0001",
          route: ["Form", "Event", "EV-2026-0001"],
          defaultView: last,
        },
        () => {}
      ).pathname,
      "/app/event/EV-2026-0001"
    );
  });
  assert.equal(isEventHomeHref("/app/event/view/list"), false);
  assert.equal(isEventHomeHref("/app/event/EV-2026-0001"), false);
  assert.equal(
    planDeskNavigation({
      href: "/app/event/view/list",
      defaultView: "List",
      route: ["Form", "Event", "EV-2026-0001"],
    }),
    "stay"
  );
  let painted = "";
  const fromBreadcrumb = applyRouterHook(
    { pathname: "/app/event", defaultView: "List" },
    (next) => {
      painted = next.pathname.endsWith("/planning") ? "Planning" : "";
      return painted;
    }
  );
  assert.equal(fromBreadcrumb.pathname, PLANNING_CANONICAL_PATH);
  assert.equal(painted, "Planning");
  const again = applyRouterHook({ ...fromBreadcrumb, lock: true }, (next) => next.pathname);
  assert.equal(again.pathname, PLANNING_CANONICAL_PATH);
  assert.equal(again.replaced, undefined);
});

test("Dokos : /desk/planning ne reboucle pas, ?view=list reste la liste", () => {
  function drive(start) {
    let url = start.pathname;
    let search = start.search || "";
    let routeOptions = start.routeOptions || null;
    let aliasHits = 0;
    let listHops = 0;
    const trace = [];
    for (let i = 0; i < 8; i++) {
      trace.push(url + search);
      if (url === "/desk/planning") {
        aliasHits += 1;
        if (aliasHits > 1) return { loop: true, trace, aliasHits, listHops, url };
        url = PLANNING_CANONICAL_PATH;
        search = "";
        continue;
      }
      if (isEventListPath(url)) break;
      if (isPlanningLocation(url) && !/view=list/.test(search)) break;
      const decision = planDeskNavigation({ pathname: url, search, routeOptions });
      if (decision === "list") {
        listHops += 1;
        if (listHops > 1) return { loop: true, trace, aliasHits, listHops, url };
        url = eventListHref(url);
        search = "";
        routeOptions = null;
        continue;
      }
      if (decision === "stay" && /view=list/.test(search) && !isEventListPath(url)) {
        url = `${url.replace(/\/$/, "")}/view/calendar/default`;
        search = "";
        routeOptions = null;
        continue;
      }
      if (decision === "planning") {
        url = PLANNING_CANONICAL_PATH;
        search = "";
        routeOptions = null;
        continue;
      }
      if (url.startsWith("/app/")) {
        url = "/desk" + url.slice(4);
        continue;
      }
      if (url === "/desk/event") {
        url = "/desk/v-and-t/event";
        continue;
      }
      break;
    }
    return { loop: trace.length >= 8, trace, aliasHits, listHops, url, search };
  }

  const breadcrumb = drive({ pathname: "/desk/event" });
  assert.equal(breadcrumb.loop, false);
  assert.equal(breadcrumb.aliasHits, 0);
  assert.equal(breadcrumb.url, PLANNING_CANONICAL_PATH);

  const fromApp = drive({ pathname: "/app/event" });
  assert.equal(fromApp.url, PLANNING_CANONICAL_PATH);
  assert.equal(fromApp.aliasHits, 0);

  const calendar = drive({ pathname: "/desk/v-and-t/event/view/calendar" });
  assert.equal(calendar.url, PLANNING_CANONICAL_PATH);

  const alias = drive({ pathname: "/desk/planning" });
  assert.equal(alias.loop, false);
  assert.equal(alias.aliasHits, 1);
  assert.equal(alias.url, PLANNING_CANONICAL_PATH);

  const canonical = drive({ pathname: PLANNING_CANONICAL_PATH });
  assert.equal(canonical.trace.length, 1);
  assert.equal(canonical.url, PLANNING_CANONICAL_PATH);

  const queryList = drive({ pathname: "/app/event", search: "?view=list" });
  assert.equal(queryList.loop, false);
  assert.equal(queryList.listHops, 1);
  assert.equal(queryList.url, "/desk/event/view/list");
  assert.equal(queryList.search, "");

  const shellList = drive({ pathname: "/desk/v-and-t/event", search: "?view=list" });
  assert.equal(shellList.listHops, 1);
  assert.equal(shellList.url, "/desk/v-and-t/event/view/list");

  const droppedOnCalendar = drive({
    pathname: "/desk/v-and-t/event/view/calendar/default",
    search: "?view=list",
  });
  assert.equal(droppedOnCalendar.listHops, 1);
  assert.equal(droppedOnCalendar.url, "/desk/v-and-t/event/view/list");

  const eatenQuery = drive({ pathname: "/desk/event", routeOptions: { view: "list" } });
  assert.equal(eatenQuery.listHops, 1);
  assert.equal(eatenQuery.url, "/desk/event/view/list");

  const explicit = drive({ pathname: "/desk/event/view/list" });
  assert.equal(explicit.listHops, 0);
  assert.equal(explicit.url, "/desk/event/view/list");

  const fallbackCalendar = drive({ pathname: "/desk/v-and-t/event/view/calendar/default" });
  assert.equal(fallbackCalendar.url, PLANNING_CANONICAL_PATH);
  assert.equal(fallbackCalendar.listHops, 0);

  assert.equal(isPlanningLocation("/desk/vt-internal/planning"), true);
  assert.equal(isPlanningLocation("/desk/planning"), true);
  assert.equal(isPlanningLocation("/app/planning"), true);
  assert.equal(isPlanningLocation("/desk/v-and-t/event"), false);
  assert.equal(planDeskNavigation({ pathname: "/desk/v-and-t/event/view/list" }), "stay");
  assert.equal(requestsExplicitList({ pathname: "/desk/event", routeOptions: { view: "list" } }), true);
});
