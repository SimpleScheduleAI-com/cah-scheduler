/**
 * One way of counting: the dashboard, the menu's badges, the To do list and the
 * schedule page give the same numbers for the same database, at 11 pm at the
 * hospital, when a server on UTC is already in tomorrow.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ManagerQueue } from "@/lib/queue/queue-line";
import { request, swapWorld, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 30_000 });
useSwapDatabase();

/** Tue, Mar 3, 11 pm in Texas; Wed, Mar 4, 05:00 UTC. */
const NOW = new Date("2026-03-04T05:00:00Z");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

async function world() {
  const w = await swapWorld();
  const { db, schema } = w;
  for (const id of ["ann", "bea", "dee"]) w.person(id);
  w.person("lead", { icuCompetencyLevel: 5, isChargeNurseQualified: true });
  w.person("cat", { homeUnit: "ICU" });
  // Over: Monday, and today's day shift (ended 19:00 at the hospital).
  w.give("ann", "2026-03-02");
  w.give("ann", "2026-03-03");
  // Wednesday: every place filled, no charge nurse.
  const wed = w.give("bea", "2026-03-04");
  // Thursday: nothing missing.
  w.give("lead", "2026-03-05", { isChargeNurse: true });
  // Friday: the charge nurse called out, nobody assigned.
  const fri = w.give("lead", "2026-03-06", {
    isChargeNurse: true,
    status: "called_out",
  });
  // Saturday: a cancelled record only, posted as an open shift, one hand up.
  const sat = w.give("dee", "2026-03-07", { status: "cancelled" });
  // ICU Wednesday: full, no charge nurse, no Level 4 or above RN.
  w.give("cat", "2026-03-04", { scheduleId: "icu" });

  const callout = (id: string, a: string, staffId: string, shiftId: string) =>
    db
      .insert(schema.callout)
      .values({ id, assignmentId: a, staffId, shiftId, reason: "sick" })
      .run();
  callout("c-fri", fri, "lead", "ms-2026-03-06");
  callout("c-old", "ann-2026-03-02", "ann", "ms-2026-03-02");
  db.insert(schema.openShift)
    .values({
      id: "o-sat",
      shiftId: "ms-2026-03-07",
      originalStaffId: "dee",
      originalAssignmentId: sat,
      reason: "leave_approved",
    })
    .run();
  db.insert(schema.openShiftInterest)
    .values({ openShiftId: "o-sat", staffId: "bea" })
    .run();
  db.insert(schema.staffLeave)
    .values({
      id: "l-bea",
      staffId: "bea",
      leaveType: "vacation",
      startDate: "2026-03-03",
      endDate: "2026-03-08",
    })
    .run();
  w.ask("s-open", [wed, "bea"]);
  w.unanswered(
    "s-waits",
    [w.give("ann", "2026-03-09"), "ann"],
    [w.give("bea", "2026-03-10"), "bea"],
  );
  // The two shifts of that swap miss nothing.
  for (const date of ["2026-03-09", "2026-03-10"])
    w.give("lead", date, { isChargeNurse: true });
  return w;
}

const dashboard = async (query = "") => {
  const route = await import("@/app/api/dashboard/route");
  return (await route.GET(request("GET", `/api/dashboard${query}`))).json();
};
const badges = async () => {
  const route = await import("@/app/api/notifications/route");
  return (await route.GET()).json();
};
const queueOf = async () => {
  const route = await import("@/app/api/queue/route");
  return (await (await route.GET()).json()) as ManagerQueue;
};

describe("the staffing numbers", () => {
  it("a full shift with no charge nurse needs attention", async () => {
    const w = await world();
    const { shiftCounts } = await import("@/lib/staffing/shift-counts");
    const by = new Map(shiftCounts(["ms", "icu"]).map((s) => [s.id, s]));
    expect(by.get("ms-2026-03-04")).toMatchObject({
      open: 0,
      noCharge: true,
      noSupervisor: false,
      needsAttention: true,
      gaps: ["no charge nurse"],
    });
    expect(by.get("ms-2026-03-05")).toMatchObject({
      needsAttention: false,
      gaps: [],
    });
    expect(by.get("ms-2026-03-06")).toMatchObject({
      open: 1,
      working: 0,
      noCharge: true,
    });
    expect(by.get(`icu-2026-03-04`)).toMatchObject({
      open: 0,
      noCharge: true,
      noSupervisor: true,
      gaps: ["no charge nurse", "no Level 4 or above RN"],
    });
    // A Level 1 nurse without a Level 5 on the shift.
    w.db
      .update(w.schema.staff)
      .set({ icuCompetencyLevel: 1 })
      .where(w.eq(w.schema.staff.id, "bea"))
      .run();
    expect(
      shiftCounts(["ms"]).find((s) => s.id === "ms-2026-03-04")!.gaps,
    ).toEqual(["no charge nurse", "no Level 5 preceptor for bea Test"]);
  });

  it("a switched-off rule asks for nothing; on-call is in no number", async () => {
    const w = await world();
    w.db
      .insert(w.schema.rule)
      .values({
        name: "Charge Nurse Required",
        ruleType: "hard",
        category: "staffing",
        description: "x",
        parameters: { evaluator: "charge-nurse" },
        isActive: false,
      })
      .run();
    const { shiftCounts, totalsOf } =
      await import("@/lib/staffing/shift-counts");
    expect(totalsOf(shiftCounts(["ms"]))).toMatchObject({
      shifts: 8,
      noCharge: 0,
    });
    w.db
      .update(w.schema.shiftDefinition)
      .set({ countsTowardStaffing: false })
      .run();
    expect(totalsOf(shiftCounts(["ms", "icu"]))).toEqual(totalsOf([]));
  });

  it("are the schedule page's places, and its charge and supervision flags", async () => {
    const w = await world();
    const { shiftCounts } = await import("@/lib/staffing/shift-counts");
    const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
    for (const evaluator of ["charge-nurse", "level2-supervision"])
      w.db
        .insert(w.schema.rule)
        .values({
          name: evaluator,
          ruleType: "hard",
          category: "staffing",
          description: "x",
          parameters: { evaluator },
        })
        .run();
    const page = await import("@/app/api/schedules/[id]/route");
    for (const id of ["ms", "icu"]) {
      const counts = shiftCounts([id]);
      const shown = (await (
        await page.GET(request("GET", `/api/schedules/${id}`), {
          params: Promise.resolve({ id }),
        })
      ).json()) as {
        shifts: { id: string; need: object; coverage: object }[];
      };
      expect(counts.map((s) => [s.id, s.need, s.coverage]).sort()).toEqual(
        shown.shifts.map((s) => [s.id, s.need, s.coverage]).sort(),
      );
      const flagged = (rule: string) =>
        [
          ...new Set(
            evaluateSchedule(id)
              .hardViolations.filter((v) => v.ruleId === rule)
              .map((v) => v.shiftId),
          ),
        ].sort();
      const staffed = counts.filter((s) => s.working > 0);
      expect(flagged("charge-nurse").length).toBeGreaterThan(0);
      expect(
        staffed
          .filter((s) => s.noCharge)
          .map((s) => s.id)
          .sort(),
      ).toEqual(flagged("charge-nurse"));
      expect(
        counts
          .filter((s) => s.noSupervisor)
          .map((s) => s.id)
          .sort(),
      ).toEqual(flagged("level2-supervision"));
    }
  });
});

describe("every page has the same number", () => {
  it("the dashboard shows eight lines and says how many there are", async () => {
    const w = await world();
    // Six more shifts with no charge nurse.
    for (const d of [11, 12, 13, 14, 15, 16]) w.give("bea", `2026-03-${d}`);
    const dash = await dashboard();
    expect(dash.attention).toHaveLength(8);
    expect(dash.attentionTotal).toBe(12);
    expect((await queueOf()).toDo).toHaveLength(12);
  });

  it("dashboard, menu and To do list", async () => {
    await world();
    const [dash, menu, queue] = [
      await dashboard(),
      await badges(),
      await queueOf(),
    ];
    const { queueCounts } = await import("@/lib/queue/manager-queue");
    expect(queueCounts(queue)).toEqual({
      toDo: 6,
      callouts: 2,
      openShifts: 1,
      leave: 1,
      swapsReady: 1,
    });
    for (const page of [dash, menu])
      expect(page).toMatchObject({
        openCallouts: 2,
        openShiftsCount: 1,
        pendingLeaveCount: 1,
        pendingSwapsCount: 1,
      });
    expect(menu.toDoCount).toBe(queue.toDo.length);
    expect(dash.attentionTotal).toBe(queue.toDo.length);
    expect(dash.attention.map((l: { id: string }) => l.id)).toEqual(
      queue.toDo.slice(0, 8).map((l) => l.id),
    );

    // Each shift still to come that needs attention is in the list, once.
    const inQueue = new Set(
      queue.toDo.filter((l) => l.gaps.length > 0).map((l) => l.shiftId),
    );
    expect(inQueue.size).toBe(dash.toCome.needAttention);
    // The one-unit views add up to the whole.
    const ms = await dashboard("?unit=Med-Surg");
    const icu = await dashboard("?unit=ICU");
    for (const key of [
      "totalSlots",
      "filledSlots",
      "openPlaces",
      "noChargeShifts",
      "noSupervisorShifts",
      "shiftsNeedAttention",
      "attentionTotal",
      "openCallouts",
    ])
      expect(ms[key] + icu[key], key).toBe(dash[key]);
  });

  it("analytics counts the same short shifts", async () => {
    await world();
    const route = await import("@/app/api/analytics/route");
    const body = await (
      await route.GET(request("GET", "/api/analytics?scheduleId=ms"))
    ).json();
    const dash = await dashboard("?unit=Med-Surg");
    expect(body.complianceMetrics.unfilledShifts).toBe(dash.understaffedShifts);
  });
});

describe("the To do list", () => {
  it("soonest first, then by risk; a covered place is not listed twice", async () => {
    await world();
    const queue = await queueOf();
    expect(queue.toDo.map((l) => [l.id, l.startsIn.text])).toEqual([
      ["gap-icu-2026-03-04", "starts in 8 hours"],
      ["gap-ms-2026-03-04", "starts in 8 hours"],
      ["swap-s-open", "starts in 8 hours"],
      ["leave-l-bea", "starts in 8 hours"],
      ["callout-c-fri", "starts in 3 days"],
      ["open-shift-o-sat", "starts in 4 days"],
    ]);
    expect(queue.waiting.map((l) => l.id)).toEqual(["swap-s-waits"]);
    expect(queue.over.map((l) => l.id)).toEqual(["callout-c-old"]);
    const [gap, , , leave, call, open] = queue.toDo;
    expect(gap).toMatchObject({
      unit: "ICU",
      what: "No charge nurse, no Level 4 or above RN.",
      when: "Wed, Mar 4, Day Shift, 07:00",
      href: "/schedule/icu",
      startsIn: { urgency: "now" },
    });
    expect(leave.what).toBe(
      "bea Test asks for leave (vacation), Tue, Mar 3 to Sun, Mar 8. 1 shift affected.",
    );
    expect(call).toMatchObject({
      what: "lead Test called out (sick). Nobody is assigned yet.",
      gaps: ["1 place open (1 any role)", "no charge nurse"],
      safety: true,
      href: "/callouts",
    });
    expect(open.what).toContain(
      "Open shift: 1 nurse raised a hand (bea Test).",
    );
    expect(queue.waiting[0].what).toContain("Waiting for bea Test to agree.");
  });

  it("an agency request is a line until somebody is assigned", async () => {
    const w = await world();
    w.db.update(w.schema.openShift).set({ status: "approved" }).run();
    expect((await queueOf()).toDo.at(-1)).toMatchObject({
      kind: "agency",
      what: expect.stringContaining(
        "Agency requested. Nobody is assigned yet.",
      ),
    });
    w.db.update(w.schema.openShift).set({ status: "filled" }).run();
    // The place is still open on the shift itself, so it is now a gap.
    expect((await queueOf()).toDo.at(-1)).toMatchObject({
      id: "gap-ms-2026-03-07",
      kind: "gap",
    });
  });

  it("a draft that covers today is listed as a draft, an empty one in one line, a later draft not at all", async () => {
    const w = await world();
    const set = (over: object) =>
      w.db
        .update(w.schema.schedule)
        .set(over)
        .where(w.eq(w.schema.schedule.id, "icu"))
        .run();
    set({ status: "draft" });
    expect((await queueOf()).toDo[0].what).toBe(
      "No charge nurse, no Level 4 or above RN. Draft, not published.",
    );
    w.db
      .delete(w.schema.assignment)
      .where(w.eq(w.schema.assignment.scheduleId, "icu"))
      .run();
    expect((await queueOf()).toDo[0]).toMatchObject({
      id: "empty-icu",
      what: 'Nobody is on "icu" yet: 1 shift to fill.',
    });
    set({ startDate: "2026-03-04" });
    expect((await queueOf()).toDo.every((l) => l.unit !== "ICU")).toBe(true);
  });

  it("writes nothing, on any of the pages", async () => {
    const w = await world();
    const before = w.everything();
    await queueOf();
    await dashboard();
    await badges();
    expect(w.everything()).toEqual(before);
  });
});

describe("per-diem staff with no dates offered", () => {
  it("looks at the period being prepared, not at dates of an earlier one", async () => {
    const w = await world();
    w.person("prn", { employmentType: "per_diem" });
    const offer = (dates: string[]) =>
      w.db
        .insert(w.schema.prnAvailability)
        .values({ staffId: "prn", scheduleId: "ms", availableDates: dates })
        .onConflictDoUpdate({
          target: [
            w.schema.prnAvailability.staffId,
            w.schema.prnAvailability.scheduleId,
          ],
          set: { availableDates: dates },
        })
        .run();
    const missing = async () => {
      const [dash, menu] = [await dashboard(), await badges()];
      expect(dash.prnMissingCount).toBe(menu.prnMissingCount);
      return menu.prnMissingCount;
    };
    offer(["2026-03-02"]); // a day that is over
    expect(await missing()).toBe(1);
    offer(["2026-03-20"]);
    expect(await missing()).toBe(0);
    w.db
      .insert(w.schema.schedule)
      .values({
        id: "ms-next",
        name: "next",
        startDate: "2026-03-30",
        endDate: "2026-04-26",
        unit: "Med-Surg",
        status: "draft",
      })
      .run();
    expect(await missing()).toBe(1);
    offer(["2026-04-01"]);
    expect(await missing()).toBe(0);
  });
});
