/**
 * The record of earlier schedules read from a real database (1.34.0), and how
 * often: once per generation (five builds) and once per rule evaluation.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  createScheduleForUnit,
  importWorkbook,
  TODAY,
  useScratchDatabase,
} from "../integration/sample-harness";

const counter = vi.hoisted(() => ({ loads: 0, later: 0 }));
// Counted at the pure half (the loader calls it once per load): the loader
// itself holds the database handle, which each test opens anew.
vi.mock("@/lib/history/fairness-history", async (original) => {
  const real =
    await original<typeof import("@/lib/history/fairness-history")>();
  return {
    ...real,
    buildFairnessHistory: (
      ...args: Parameters<typeof real.buildFairnessHistory>
    ) => {
      counter.loads++;
      return real.buildFairnessHistory(...args);
    },
  };
});
vi.mock("@/lib/history/later-weekends", async (original) => {
  const real = await original<typeof import("@/lib/history/later-weekends")>();
  return {
    ...real,
    buildLaterWeekends: (
      ...args: Parameters<typeof real.buildLaterWeekends>
    ) => {
      counter.later++;
      return real.buildLaterWeekends(...args);
    },
  };
});

useScratchDatabase();
vi.setConfig({ testTimeout: 180_000 });
beforeEach(() => {
  counter.loads = 0;
});

const JANUARY = { start: "2027-01-04", end: "2027-01-31" };
const FEBRUARY = { start: "2027-02-01", end: "2027-02-14" };

async function world() {
  const body = await importWorkbook(buildSampleWorkbook(TODAY));
  const { db } = await import("@/db");
  const schema = await import("@/db/schema");
  const { and, eq } = await import("drizzle-orm");
  const january = await createScheduleForUnit("Med-Surg", JANUARY);
  const february = await createScheduleForUnit("Med-Surg", FEBRUARY);
  const nurses = db
    .select()
    .from(schema.staff)
    .all()
    .filter((s) => s.homeUnit === "Med-Surg" && s.role === "RN");
  const work = (
    staffId: string,
    date: string,
    status: (typeof schema.assignment.$inferInsert)["status"] = "assigned",
    scheduleId = january,
  ) => {
    const shift = db
      .select()
      .from(schema.shift)
      .where(
        and(
          eq(schema.shift.scheduleId, scheduleId),
          eq(schema.shift.date, date),
        ),
      )
      .get()!;
    db.insert(schema.assignment)
      .values({ scheduleId, shiftId: shift.id, staffId, status })
      .run();
  };
  const { buildSchedulerContext } =
    await import("@/lib/engine/scheduler/index");
  return {
    body,
    db,
    schema,
    january,
    february,
    nurses,
    work,
    contextOf: buildSchedulerContext,
  };
}

describe("loadFairnessHistory", () => {
  it("counts working shifts only: called out, swapped away and the 'cancelled' rows kept as history do not count", async () => {
    const w = await world();
    const [a, b, c, d, e] = w.nurses;
    w.work(a.id, "2027-01-23");
    w.work(b.id, "2027-01-23", "called_out");
    w.work(c.id, "2027-01-23", "cancelled");
    w.work(d.id, "2027-01-23", "swapped");
    w.work(e.id, "2027-01-23", "confirmed");
    const { fairnessHistory: h } = w.contextOf(w.february);
    const worked = (id: string) => [...(h!.earlierWeekends.get(id) ?? [])];
    expect(worked(a.id)).toEqual(["2027-01-23"]);
    expect(worked(e.id)).toEqual(["2027-01-23"]);
    for (const n of [b, c, d]) expect(worked(n.id)).toEqual([]);
    expect(h!.schedulesRead.map((s) => s.id)).toEqual([w.january]);
  });

  it("reads approved leave before the schedule for the weekends she could have worked, and no other leave", async () => {
    const w = await world();
    const [a, b, c] = w.nurses.filter((n) => !n.weekendExempt);
    // Somebody works in January, else it is not the record (1.34.1).
    w.work(c.id, "2027-01-23");
    for (const [staffId, status] of [
      [a.id, "approved"],
      [b.id, "pending"],
    ] as const)
      w.db
        .insert(w.schema.staffLeave)
        .values({
          staffId,
          leaveType: "vacation",
          startDate: "2027-01-11",
          endDate: "2027-01-17",
          status,
        })
        .run();
    const { fairnessHistory: h } = w.contextOf(w.february);
    expect(h!.available.get(a.id)!.has("2027-01-16")).toBe(false);
    expect(h!.available.get(b.id)!.has("2027-01-16")).toBe(true);
    expect(h!.available.get(a.id)!.has("2027-01-23")).toBe(true);
  });

  it("the 7-day window that feeds rest and hours is what it was: January's older weekends are not rows", async () => {
    const w = await world();
    const [a] = w.nurses;
    for (const d of ["2027-01-16", "2027-01-23", "2027-01-30"]) w.work(a.id, d);
    const context = w.contextOf(w.february);
    expect(
      context.priorAssignments!.filter((p) => p.staffId === a.id),
    ).toHaveLength(1);
    expect(context.fairnessHistory!.earlierWeekends.get(a.id)!.size).toBe(3);
  });
});

describe("how often the record is read", () => {
  it("once for a whole generation, and once for a rule evaluation", async () => {
    const w = await world();
    const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
    const job = w.db
      .insert(w.schema.generationJob)
      .values({ scheduleId: w.february, status: "pending", progress: 0 })
      .returning()
      .get();
    counter.loads = 0;
    await runGenerationJob(job.id, w.february, { seed: 1 });
    expect(counter.loads).toBe(1);
    const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
    counter.loads = 0;
    evaluateSchedule(w.february);
    expect(counter.loads).toBe(1);
  });

  it("the weekends of a later schedule once for a whole generation, and never for the rules", async () => {
    const w = await world();
    for (const date of ["2027-02-06", "2027-02-13"])
      w.work(w.nurses[0].id, date, "assigned", w.february);
    const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
    const job = w.db
      .insert(w.schema.generationJob)
      .values({ scheduleId: w.january, status: "pending", progress: 0 })
      .returning()
      .get();
    counter.later = 0;
    await runGenerationJob(job.id, w.january, { seed: 1 });
    expect(counter.later).toBe(1);
    const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
    evaluateSchedule(w.january);
    expect(counter.later).toBe(1);
  });
});
