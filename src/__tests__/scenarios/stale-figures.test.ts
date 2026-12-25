/**
 * An option's figures are stored when it is made and never worked out again.
 * When the schedule, or an earlier schedule they were counted with, has changed
 * since, the card and the options list say so in one line (1.37.0). Real routes,
 * scratch database, Mon, Mar 2.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { StaleFiguresNote } from "@/components/schedule/stale-figures-note";
import type { FairnessFigures } from "@/lib/scenarios/fairness-order";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { request } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

const MADE = "2026-02-27 15:30:00";
const read = (
  schedules: { name: string; unit: string; posted: boolean }[],
): FairnessFigures => ({
  staffOvertime: 0,
  mostOvertime: { count: 0, staffIds: [] },
  mostUnmetPreferences: { count: 0, staffIds: [] },
  unmetPreferences: 0,
  mostWeekendShifts: { count: 0, staffIds: [] },
  regularWeekendShifts: 0,
  history: { before: "2026-03-02", from: "2025-09-01", schedules },
});

/** Med-Surg's March has two options, counted with February (a draft then). */
async function world() {
  const w = await leaveWorld();
  const { db, schema, eq } = w;
  for (const id of ["ann", "bea"]) w.person(id);
  w.addSchedule("feb", "draft");
  db.update(schema.schedule)
    .set({
      name: "February",
      startDate: "2026-02-02",
      endDate: "2026-03-01",
      createdAt: "2026-01-20 09:00:00",
    })
    .where(eq(schema.schedule.id, "feb"))
    .run();
  const febShift = w.work("ann", "2026-02-10", "feb");
  const own = w.work("bea", day(9));
  const log = (
    entityType: (typeof schema.exceptionLog.$inferInsert)["entityType"],
    entityId: string,
    action: (typeof schema.exceptionLog.$inferInsert)["action"],
    over: Partial<typeof schema.exceptionLog.$inferInsert> = {},
  ) =>
    db
      .insert(schema.exceptionLog)
      .values({ entityType, entityId, action, description: "x", ...over })
      .run();
  // Before the options were made: a hand change of both. Says nothing.
  log("assignment", own, "manual_assignment", { createdAt: MADE });
  log("assignment", febShift, "manual_assignment", { createdAt: MADE });
  for (const name of ["Fairness Optimized", "Cost Optimized"])
    db.insert(schema.scenario)
      .values({
        id: name,
        scheduleId: "ms",
        name,
        createdAt: MADE,
        offered: name === "Cost Optimized" ? true : null,
        assignmentSnapshot: [],
        fairnessFigures: read([
          { name: "February", unit: "Med-Surg", posted: false },
        ]),
      })
      .run();
  log("schedule", "ms", "schedule_auto_generated", { createdAt: MADE });
  const stale = async () => {
    const route = await import("@/app/api/scenarios/route");
    const rows = (await (
      await route.GET(request("GET", "/api/scenarios?scheduleId=ms"))
    ).json()) as { figuresChangedSince: boolean }[];
    expect(rows).toHaveLength(2);
    return rows.map((r) => r.figuresChangedSince);
  };
  return { ...w, own, febShift, log, stale };
}
const YES = [true, true];
const NO = [false, false];

describe("figures stored on an option", () => {
  it("are today's while nothing changed, also when the schedules are published", async () => {
    const w = await world();
    expect(await w.stale()).toEqual(NO);
    for (const id of ["feb", "ms"]) {
      w.db
        .update(w.schema.schedule)
        .set({ status: "published", publishedAt: "2026-03-02T18:00:00.000Z" })
        .where(w.eq(w.schema.schedule.id, id))
        .run();
      w.log("schedule", id, "published");
    }
    expect(await w.stale()).toEqual(NO);
  });

  it("are old after a change of the schedule itself: a callout, a leave", async () => {
    const w = await world();
    const route = await import("@/app/api/callouts/route");
    const res = await route.POST(
      request("POST", "/api/callouts", {
        assignmentId: w.own,
        staffId: "bea",
        shiftId: w.assignmentRow(w.own).shiftId,
        reason: "sick",
      }),
    );
    expect(res.status).toBe(201);
    expect(await w.stale()).toEqual(YES);
  });

  it("are old after a nurse is taken off the earlier schedule by hand", async () => {
    const w = await world();
    const route = await import("@/app/api/schedules/[id]/assignments/route");
    const res = await route.DELETE(
      request(
        "DELETE",
        `/api/schedules/feb/assignments?assignmentId=${w.febShift}`,
      ),
    );
    expect(res.status).toBe(200);
    expect(await w.stale()).toEqual(YES);
  });

  it("are old when the earlier schedule is generated again", async () => {
    const w = await world();
    w.log("schedule", "feb", "schedule_auto_generated");
    expect(await w.stale()).toEqual(YES);
  });

  it("are old when the earlier draft was cleared by a run for all units that did not reach it", async () => {
    const w = await world();
    w.log("schedule", "feb", "updated", { newState: { name: "Feb" } });
    expect(await w.stale()).toEqual(NO);
    w.log("schedule", "feb", "updated", { newState: { clearedForJob: "j" } });
    expect(await w.stale()).toEqual(YES);
  });

  it("are old when another schedule counts in the place of the earlier one", async () => {
    const second = await world();
    second.addSchedule("feb2", "draft");
    second.db
      .update(second.schema.schedule)
      .set({
        name: "February, second try",
        startDate: "2026-02-02",
        endDate: "2026-03-01",
        createdAt: "2026-03-01 09:00:00",
      })
      .where(second.eq(second.schema.schedule.id, "feb2"))
      .run();
    second.work("ann", "2026-02-11", "feb2");
    expect(await second.stale()).toEqual(YES);
  });

  it("start again from an option that is applied; a change after it counts", async () => {
    const w = await world();
    w.log("assignment", w.own, "manual_assignment");
    expect(await w.stale()).toEqual(YES);
    w.log("scenario", "Cost Optimized", "scenario_applied");
    expect(await w.stale()).toEqual(NO);
    w.log("assignment", w.own, "manual_assignment");
    expect(await w.stale()).toEqual(YES);
  });

  it("are not touched by a change of a schedule they never read", async () => {
    const w = await world();
    w.addSchedule("later", "draft");
    w.db
      .update(w.schema.schedule)
      .set({ startDate: "2026-04-13", endDate: "2026-05-10" })
      .where(w.eq(w.schema.schedule.id, "later"))
      .run();
    const later = w.work("ann", "2026-04-18", "later");
    w.log("assignment", later, "manual_assignment");
    expect(await w.stale()).toEqual(NO);
  });
});

/** Every kind of change the figures are counted from, through the real route. */
describe("figures are old after", () => {
  /** World plus the routes; the February shift is bea's weekend one, ann keeps February a real draft. */
  async function more() {
    const w = await world();
    const sat = w.work("bea", "2026-02-21", "feb");
    // The options are made after that.
    w.log("schedule", "ms", "schedule_auto_generated", { createdAt: MADE });
    const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
    const status = async (id: string, to: string) => {
      const route = await import("@/app/api/schedules/[id]/route");
      const res = await route.PUT(
        request("PUT", `/api/schedules/${id}`, { status: to, reason: "x" }),
        ctx(id),
      );
      expect(res.status).toBe(200);
    };
    const staffPut = async (id: string, body: Record<string, unknown>) => {
      const route = await import("@/app/api/staff/[id]/route");
      const res = await route.PUT(
        request("PUT", `/api/staff/${id}`, body),
        ctx(id),
      );
      expect(res.status).toBe(200);
    };
    const publishFeb = () =>
      w.db
        .update(w.schema.schedule)
        .set({ status: "published", publishedAt: "2026-02-01T00:00:00.000Z" })
        .where(w.eq(w.schema.schedule.id, "feb"))
        .run();
    expect(await w.stale()).toEqual(NO);
    return { ...w, sat, ctx, status, staffPut, publishFeb };
  }
  type W = Awaited<ReturnType<typeof more>>;

  const KINDS: [string, (w: W) => unknown][] = [
    [
      "leave approved over a shift of the earlier schedule",
      async (w) => {
        w.publishFeb();
        w.leave("bea", "2026-02-21");
        expect((await w.approve()).status).toBe(200);
        expect(w.statusOf(w.sat)).toBe("cancelled");
      },
    ],
    [
      "leave approved over a shift of the schedule itself",
      async (w) => {
        w.leave("bea", day(9));
        expect((await w.approve()).status).toBe(200);
      },
    ],
    [
      "leave approved on days of this schedule without a shift",
      async (w) => {
        w.leave("ann", day(14), day(15));
        expect((await w.approve()).status).toBe(200);
      },
    ],
    [
      "leave approved on past days without a shift",
      async (w) => {
        w.leave("ann", "2025-11-26", "2025-11-28");
        expect((await w.approve()).status).toBe(200);
      },
    ],
    [
      "an approved leave cancelled",
      async (w) => {
        w.leave("ann", day(14), day(15), { status: "approved" });
        const res = await w.decide("leave", {
          status: "cancelled",
          cancelReason: "Trip off",
        });
        expect(res.status).toBe(200);
      },
    ],
    [
      "a nurse added by hand",
      async (w) => {
        const route =
          await import("@/app/api/schedules/[id]/assignments/route");
        const res = await route.POST(
          request("POST", "/api/schedules/ms/assignments", {
            shiftId: w.addShift(day(12), "ms-day", "ms"),
            staffId: "ann",
            reason: "short",
          }),
          w.ctx("ms"),
        );
        expect(res.status).toBe(201);
      },
    ],
    [
      "a nurse removed by hand",
      async (w) => {
        const route =
          await import("@/app/api/schedules/[id]/assignments/route");
        const res = await route.DELETE(
          request(
            "DELETE",
            `/api/schedules/ms/assignments?assignmentId=${w.own}&reason=low`,
          ),
        );
        expect(res.status).toBe(200);
      },
    ],
    [
      "a callout on the earlier schedule",
      async (w) => {
        w.publishFeb();
        w.log("callout", "gone", "callout_logged", {
          newState: { shiftId: w.assignmentRow(w.sat).shiftId },
        });
      },
    ],
    [
      "a callout filled",
      (w) =>
        w.log("assignment", "ann", "manual_assignment", {
          newState: { shiftId: w.assignmentRow(w.own).shiftId },
        }),
    ],
    [
      "a nurse put back on a shift",
      (w) => w.log("assignment", w.own, "updated"),
    ],
    [
      "an open shift filled",
      (w) => {
        const id = w.openShiftRow(w.own);
        w.log("open_shift", id, "open_shift_filled");
      },
    ],
    [
      "a swap approved, between two schedules",
      (w) => {
        w.ask("s", [w.own, "bea"], [w.febShift, "ann"], "approved");
        w.log("swap_request", "s", "swap_approved");
      },
    ],
    [
      "an open swap approved",
      (w) => {
        w.ask("s", [w.own, "bea"], undefined, "approved");
        w.log("swap_request", "s", "open_swap_approved");
      },
    ],
    [
      "a new kind of entry about a shift, not on any list",
      (w) => w.log("assignment", w.own, "pull_back"),
    ],
    [
      "an option applied to the earlier schedule",
      (w) => {
        w.db
          .insert(w.schema.scenario)
          .values({ id: "feb option", scheduleId: "feb", name: "Cost" })
          .run();
        w.log("scenario", "feb option", "scenario_applied");
      },
    ],
    [
      "the earlier schedule archived",
      async (w) => {
        await w.status("feb", "archived");
      },
    ],
    [
      "another schedule of the same name published in the place of the earlier one",
      async (w) => {
        w.addSchedule("feb2", "draft");
        w.db
          .update(w.schema.schedule)
          .set({
            name: "February",
            startDate: "2026-02-02",
            endDate: "2026-03-01",
            createdAt: "2026-01-10 09:00:00",
          })
          .where(w.eq(w.schema.schedule.id, "feb2"))
          .run();
        w.work("ann", "2026-02-11", "feb2");
        expect(await w.stale()).toEqual(NO);
        await w.status("feb2", "published");
      },
    ],
    ["contract hours", (w) => w.staffPut("ann", { fte: 0.5 })],
    ["the role", (w) => w.staffPut("ann", { role: "LPN" })],
    ["the home unit", (w) => w.staffPut("ann", { homeUnit: "ICU" })],
    ["weekend-exempt", (w) => w.staffPut("ann", { weekendExempt: true })],
    ["the hire date", (w) => w.staffPut("ann", { hireDate: "2026-01-15" })],
    ["a nurse marked inactive", (w) => w.staffPut("ann", { isActive: false })],
    [
      "the employment type",
      (w) => w.staffPut("ann", { employmentType: "per_diem" }),
    ],
    [
      "a nurse added",
      async () => {
        const route = await import("@/app/api/staff/route");
        const res = await route.POST(
          request("POST", "/api/staff", {
            firstName: "New",
            lastName: "Nurse",
            role: "RN",
            employmentType: "full_time",
            fte: 1,
            hireDate: "2026-03-02",
            homeUnit: "Med-Surg",
            icuCompetencyLevel: 3,
          }),
        );
        expect(res.status).toBe(201);
      },
    ],
    [
      "a nurse deleted",
      async (w) => {
        w.db.delete(w.schema.assignment).run();
        w.work("bea", "2026-02-10", "feb");
        const route = await import("@/app/api/staff/[id]/route");
        const res = await route.DELETE(
          request("DELETE", "/api/staff/ann"),
          w.ctx("ann"),
        );
        expect(res.status).toBe(200);
      },
    ],
    [
      "what a nurse asked for",
      async () => {
        const route =
          await import("@/app/api/staff-preferences/[staffId]/route");
        const res = await route.PUT(
          request("PUT", "/api/staff-preferences/ann", { avoidWeekends: true }),
          { params: Promise.resolve({ staffId: "ann" }) },
        );
        expect(res.status).toBeLessThan(300);
      },
    ],
    [
      "a holiday added to the list",
      async () => {
        const route = await import("@/app/api/holidays/route");
        await route.POST(
          request("POST", "/api/holidays", {
            name: "Founders' Day",
            date: "2025-10-01",
          }),
        );
      },
    ],
    [
      "a holiday taken off the list",
      async (w) => {
        const h = w.db
          .insert(w.schema.publicHoliday)
          .values({ name: "Christmas Day", date: "2025-12-25", year: 2025 })
          .returning()
          .get();
        const route = await import("@/app/api/holidays/[id]/route");
        await route.DELETE(
          request("DELETE", `/api/holidays/${h.id}`),
          w.ctx(h.id),
        );
      },
    ],
    [
      "the unit's weekend limit",
      async (w) => {
        const u = w.db.select().from(w.schema.unit).all()[0];
        expect(u.name).toBe("Med-Surg");
        const route = await import("@/app/api/units/[id]/route");
        await route.PUT(
          request("PUT", `/api/units/${u.id}`, { weekendShiftsRequired: 2 }),
          w.ctx(u.id),
        );
      },
    ],
    [
      "any other setting of the unit",
      async (w) => {
        const u = w.db.select().from(w.schema.unit).all()[0];
        const route = await import("@/app/api/units/[id]/route");
        await route.PUT(
          request("PUT", `/api/units/${u.id}`, { minStaffDay: 4 }),
          w.ctx(u.id),
        );
      },
    ],
  ];
  it.each(KINDS)("%s", async (_, change) => {
    const w = await more();
    await change(w);
    expect(await w.stale()).toEqual(YES);
  });

  const NOT: [string, (w: W) => unknown][] = [
    [
      "publishing the schedule itself",
      async (w) => {
        await w.status("ms", "draft");
        await w.status("ms", "published");
      },
    ],
    [
      "publishing or unpublishing the only earlier schedule",
      async (w) => {
        await w.status("feb", "published");
        await w.status("feb", "draft");
      },
    ],
    [
      "an edit of a staff record that no figure reads",
      (w) => w.staffPut("ann", { phone: "555-0100", hourlyRate: 40 }),
    ],
    [
      "a change of a nurse of another unit",
      (w) => {
        w.person("ivy", { homeUnit: "ICU" });
        return w.staffPut("ivy", { fte: 0.5 });
      },
    ],
    [
      "leave of a nurse who does not share, or on days nobody reads",
      async (w) => {
        w.person("ivy", { homeUnit: "ICU" });
        w.leave("ivy", day(14));
        expect((await w.approve()).status).toBe(200);
        w.db.delete(w.schema.staffLeave).run();
        w.leave("ann", "2026-05-01");
        expect((await w.approve()).status).toBe(200);
      },
    ],
    [
      "leave asked for, and denied",
      async (w) => {
        w.leave("ann", day(14));
        expect((await w.deny()).status).toBe(200);
      },
    ],
    [
      "an open shift posted by hand, or cancelled",
      async (w) => {
        w.db
          .update(w.schema.assignment)
          .set({ status: "cancelled" })
          .where(w.eq(w.schema.assignment.id, w.own))
          .run();
        const res = await w.createOpenShift({
          shiftId: w.assignmentRow(w.own).shiftId,
          originalStaffId: "bea",
          reason: "other",
        });
        expect(res.status).toBe(201);
        await w.putOpenShift(res.body.id, { action: "cancel" });
      },
    ],
    [
      "the unit's description, or its settings saved as they were",
      async (w) => {
        const u = w.db.select().from(w.schema.unit).all()[0];
        const route = await import("@/app/api/units/[id]/route");
        await route.PUT(
          request("PUT", `/api/units/${u.id}`, {
            description: "Second floor",
            minStaffDay: u.minStaffDay,
          }),
          w.ctx(u.id),
        );
      },
    ],
    [
      "a setting of another unit",
      async (w) => {
        const u = w.db
          .insert(w.schema.unit)
          .values({ name: "Annex" })
          .returning()
          .get();
        const route = await import("@/app/api/units/[id]/route");
        await route.PUT(
          request("PUT", `/api/units/${u.id}`, { maxConsecutiveWeekends: 3 }),
          w.ctx(u.id),
        );
      },
    ],
  ];
  it.each(NOT)("but not after %s", async (_, change) => {
    const w = await more();
    await change(w);
    expect(await w.stale()).toEqual(NO);
  });
});

/** Shifts in another unit's schedule for the same weeks: March 14 is a Saturday. */
describe("a change in the ICU's schedule for the same weeks", () => {
  const remove = async (id: string) => {
    const route = await import("@/app/api/schedules/[id]/assignments/route");
    const res = await route.DELETE(
      request(
        "DELETE",
        `/api/schedules/icu/assignments?assignmentId=${id}&reason=low`,
      ),
    );
    expect(res.status).toBe(200);
  };

  it("counts when a nurse of this unit loses a weekend shift by hand", async () => {
    const w = await world();
    const icu = w.work("ann", day(14), "icu");
    expect(await w.stale()).toEqual(NO);
    await remove(icu);
    expect(await w.stale()).toEqual(YES);
  });

  it("counts when she is put on one, or swaps into one", async () => {
    const w = await world();
    const icu = w.work("ann", day(14), "icu");
    w.log("assignment", icu, "manual_assignment");
    expect(await w.stale()).toEqual(YES);
    w.db.delete(w.schema.exceptionLog).run();
    w.log("schedule", "ms", "schedule_auto_generated", { createdAt: MADE });
    expect(await w.stale()).toEqual(NO);
    w.ask("s", [icu, "ann"], undefined, "approved");
    w.log("swap_request", "s", "open_swap_approved");
    expect(await w.stale()).toEqual(YES);
  });

  it("counts on a holiday in the week", async () => {
    const w = await world();
    w.db
      .insert(w.schema.publicHoliday)
      .values({ name: "Founders' Day", date: day(11), year: 2026 })
      .run();
    await remove(w.work("ann", day(11), "icu"));
    expect(await w.stale()).toEqual(YES);
  });

  it("does not count on another weekday, for an ICU nurse, or in a replaced draft", async () => {
    const w = await world();
    w.person("ivy", { homeUnit: "ICU" });
    await remove(w.work("ann", day(12), "icu"));
    await remove(w.work("ivy", day(14), "icu"));
    expect(await w.stale()).toEqual(NO);
    const gone = w.work("ann", day(14), "icu");
    w.db
      .update(w.schema.schedule)
      .set({ status: "archived" })
      .where(w.eq(w.schema.schedule.id, "icu"))
      .run();
    w.log("assignment", gone, "manual_assignment");
    expect(await w.stale()).toEqual(NO);
  });

  it("generated again: counts only when a nurse of this unit works a weekend in it", async () => {
    const w = await world();
    w.person("ivy", { homeUnit: "ICU" });
    w.work("ivy", day(14), "icu");
    w.log("schedule", "icu", "schedule_auto_generated");
    expect(await w.stale()).toEqual(NO);
    w.work("ann", day(15), "icu");
    expect(await w.stale()).toEqual(YES);
  });

  it("a draft archived: her shifts there stop counting", async () => {
    const w = await world();
    w.work("ann", day(14), "icu");
    w.log("schedule", "icu", "updated", {
      previousState: { status: "draft" },
      newState: { status: "archived" },
    });
    w.db
      .update(w.schema.schedule)
      .set({ status: "archived" })
      .where(w.eq(w.schema.schedule.id, "icu"))
      .run();
    expect(await w.stale()).toEqual(YES);
  });
});

describe("a rule changed after the options were made", () => {
  const PARAMETERS = { evaluator: "consecutive-weekends", penalty: 1 };
  async function ruled() {
    const w = await world();
    const rule = w.db
      .insert(w.schema.rule)
      .values({
        name: "Weekends in a Row",
        ruleType: "soft",
        category: "fairness",
        parameters: PARAMETERS,
        weight: 1,
        isActive: true,
      })
      .returning()
      .get();
    const route = await import("@/app/api/rules/[id]/route");
    const ctx = { params: Promise.resolve({ id: rule.id }) };
    const put = async (body: object) =>
      expect(
        (await route.PUT(request("PUT", `/api/rules/${rule.id}`, body), ctx))
          .status,
      ).toBe(200);
    const remove = () =>
      route.DELETE(request("DELETE", `/api/rules/${rule.id}`), ctx);
    return { ...w, put, remove };
  }

  it.each([
    ["turned off", { isActive: false }],
    ["another number", { parameters: { ...PARAMETERS, penalty: 2 } }],
    ["another weight", { weight: 3 }],
  ])("makes the figures old: %s", async (_, change) => {
    const w = await ruled();
    await w.put(change);
    expect(await w.stale()).toEqual(YES);
  });

  it("makes the figures old: removed", async () => {
    const w = await ruled();
    expect((await w.remove()).status).toBe(200);
    expect(await w.stale()).toEqual(YES);
  });

  it("makes the figures old: a new one", async () => {
    const added = await ruled();
    const { POST } = await import("@/app/api/rules/route");
    const res = await POST(
      request("POST", "/api/rules", {
        name: "New",
        ruleType: "soft",
        category: "fairness",
        parameters: { evaluator: "x" },
      }),
    );
    expect(res.status).toBe(201);
    expect(await added.stale()).toEqual(YES);
  });

  it("does not when it is saved as it was", async () => {
    const w = await ruled();
    await w.put({ isActive: true, parameters: PARAMETERS });
    expect(await w.stale()).toEqual(NO);
  });
});

describe("the line", () => {
  it("says when the options were made, and where today's figures are", () => {
    const html = renderToStaticMarkup(
      createElement(StaleFiguresNote, { madeAt: "2026-12-24T07:53:00" }),
    );
    expect(html).toContain(
      "These figures are from when the options were made (Dec 24, 2026, 7:53 AM). Shifts, approved leave, a staff record, a rule or a setting has changed since; the schedule page shows today&#x27;s figures.",
    );
  });
});
