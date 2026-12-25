/**
 * "Generate all units for these dates": the group of draft schedules with
 * exactly the same dates, tightest unit first, run one after the other, and the
 * process-wide lock every generation goes through.
 *
 * Real two-unit data (the demo hospital: Med-Surg and ICU, with three
 * cross-trained nurses), generated through the real group runner and the real
 * generate route. The scratch-DB hooks and the import helpers live in
 * ./sample-harness.ts; the cross-unit checks are those of two-units.test.ts.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import { GENERATION_FAILED } from "@/lib/plain-error";
import { isQualifiedForUnit } from "@/lib/staffing/unit-qualification";
import {
  SCHEDULE_END,
  SCHEDULE_START,
  TODAY,
  addIsoDays,
  createScheduleForUnit,
  importWorkbook,
  readGenerated,
  useScratchDatabase,
} from "./sample-harness";
import type { Generated, ImportBody } from "./sample-harness";
import { ICU_MIX, MED_SURG_MIX, unitBounds } from "./fair-bounds";

vi.setConfig({ testTimeout: 300_000 });

useScratchDatabase();

const PERIOD = { start: SCHEDULE_START, end: SCHEDULE_END };
// A second period for the same hospital, well clear of PERIOD (no shared days,
// more than a week apart, so neither sees the other as outside assignments).
const OTHER_PERIOD = {
  start: addIsoDays(SCHEDULE_END, 30),
  end: addIsoDays(SCHEDULE_END, 30 + 13),
};
const MIXES = { "Med-Surg": MED_SURG_MIX, ICU: ICU_MIX } as const;
type UnitName = keyof typeof MIXES;

afterEach(async () => {
  const group = await import("@/lib/engine/scheduler/group");
  group.__setGroupTestHooks({});
  // The queued marks live on globalThis, which outlives a test's database.
  const status = await import("@/lib/schedules/generation-status");
  for (const id of status.queuedJobIds()) status.unmarkJobQueued(id);
});

/** Imports the sample and creates one draft per unit for PERIOD. */
async function sampleWithDrafts() {
  const importBody = await importWorkbook(buildSampleWorkbook(TODAY));
  expect(importBody.warnings).toEqual([]);
  const medSurgId = await createScheduleForUnit("Med-Surg", PERIOD);
  const icuId = await createScheduleForUnit("ICU", PERIOD);
  return { importBody, medSurgId, icuId };
}

async function createJob(scheduleId: string): Promise<string> {
  const { db } = await import("@/db");
  const { generationJob } = await import("@/db/schema");
  return db
    .insert(generationJob)
    .values({
      scheduleId,
      status: "pending",
      progress: 0,
      currentPhase: "Queued",
    })
    .returning()
    .get().id;
}

async function jobRow(jobId: string) {
  const { db } = await import("@/db");
  const { generationJob } = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  return db
    .select()
    .from(generationJob)
    .where(eq(generationJob.id, jobId))
    .get()!;
}

async function assignmentRows(scheduleId: string) {
  const { db } = await import("@/db");
  const { assignment } = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  return db
    .select()
    .from(assignment)
    .where(eq(assignment.scheduleId, scheduleId))
    .all()
    .sort((a, b) => a.id.localeCompare(b.id));
}

async function scenarioNames(scheduleId: string) {
  const { db } = await import("@/db");
  const { scenario } = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  return db
    .select()
    .from(scenario)
    .where(eq(scenario.scheduleId, scheduleId))
    .all()
    .map((s) => s.name)
    .sort();
}

/** Polls `read` every 100 ms (real timers) until it returns something. */
async function waitFor<T>(read: () => Promise<T | undefined>, what: string) {
  for (let i = 0; i < 3000; i++) {
    const v = await read();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Overlap and rest below 10 hours, per nurse across every schedule. */
async function overlapAndRest(nameOf: (id: string) => string) {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const { isWorkingStatus } = await import("@/lib/staffing/load");
  const { toDateTime, shiftEndDateTime } =
    await import("@/lib/engine/scheduler/state");
  const rows = db
    .select({
      status: s.assignment.status,
      staffId: s.assignment.staffId,
      unit: s.schedule.unit,
      date: s.shift.date,
      startTime: s.shiftDefinition.startTime,
      hours: s.shiftDefinition.durationHours,
    })
    .from(s.assignment)
    .innerJoin(s.shift, eq(s.assignment.shiftId, s.shift.id))
    .innerJoin(
      s.shiftDefinition,
      eq(s.shift.shiftDefinitionId, s.shiftDefinition.id),
    )
    .innerJoin(s.schedule, eq(s.assignment.scheduleId, s.schedule.id))
    .all()
    .filter((r) => isWorkingStatus(r.status))
    .map((r) => ({
      ...r,
      start: toDateTime(r.date, r.startTime),
      end: shiftEndDateTime(r.date, r.startTime, r.hours),
    }));
  const byStaff = new Map<string, typeof rows>();
  for (const r of rows)
    byStaff.set(r.staffId, [...(byStaff.get(r.staffId) ?? []), r]);
  const problems: string[] = [];
  for (const [staffId, list] of byStaff) {
    list.sort((a, b) => a.start.getTime() - b.start.getTime());
    let latest: (typeof rows)[number] | undefined;
    for (const w of list) {
      if (latest) {
        const gap = (w.start.getTime() - latest.end.getTime()) / 3_600_000;
        if (gap < 10)
          problems.push(
            `${nameOf(staffId)}: ${gap} h between ${latest.date} ${latest.unit} and ${w.date} ${w.unit}`,
          );
      }
      if (!latest || w.end > latest.end) latest = w;
    }
  }
  return problems;
}

/** What two-units.test.ts asserts of two generated schedules, for the group's. */
async function checkTogether(runs: Record<UnitName, Generated>, label: string) {
  const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
  const units = Object.keys(runs) as UnitName[];
  const staffById = runs[units[0]].staffById;
  const nameOf = (id: string) => {
    const p = staffById.get(id);
    return `${p?.firstName} ${p?.lastName}`;
  };
  expect
    .soft(await overlapAndRest(nameOf), `${label}: overlap or rest`)
    .toEqual([]);
  for (const unit of units) {
    const run = runs[unit];
    const unqualified = run.working
      .filter((a) => {
        const p = run.staffById.get(a.staffId);
        return (
          !p ||
          !isQualifiedForUnit(
            {
              homeUnit: p.homeUnit,
              crossTrainedUnits: p.crossTrainedUnits ?? [],
            },
            unit,
          )
        );
      })
      .map((a) => nameOf(a.staffId));
    expect.soft(unqualified, `${label}: ${unit} unqualified`).toEqual([]);
    const result = evaluateSchedule(run.scheduleId);
    expect
      .soft(
        result.hardViolations.map(
          (v) => `${v.ruleId} ${v.description} ${v.shiftId ?? ""}`,
        ),
        `${label}: ${unit} compliance issues`,
      )
      .toEqual([]);
    const bounds = await unitBounds(run, MIXES[unit]);
    bounds.checkBounds(`${label} ${unit}`, run.working);
  }
}

describe("tightness", () => {
  it("is the weekly hours the grid needs over the weekly contract hours of the qualified regular staff", async () => {
    const { computeTightness } = await import("@/lib/engine/scheduler/group");
    // Two shifts a day of 12 hours: needs 3 and 2 people = (3 + 2) x 12 x 7 hours a week.
    // Staff: 36 + 36 + 20 = 92 contract hours a week.
    const t = computeTightness({
      grid: [
        { hours: 12, needTotal: 3 },
        { hours: 12, needTotal: 2 },
      ],
      staffWeeklyHours: [36, 36, 20],
    });
    expect(t.needHours).toBe(420);
    expect(t.capacityHours).toBe(92);
    expect(t.tightness).toBeCloseTo(420 / 92, 10);
    expect(
      computeTightness({
        grid: [{ hours: 8, needTotal: 1 }],
        staffWeeklyHours: [],
      }).tightness,
    ).toBe(Number.POSITIVE_INFINITY);
    expect(computeTightness({ grid: [], staffWeeklyHours: [] }).tightness).toBe(
      0,
    );
  });

  it("orders tightest first, ties by unit name", async () => {
    const { orderTightestFirst } = await import("@/lib/engine/scheduler/group");
    const order = orderTightestFirst([
      { scheduleId: "a", unit: "Med-Surg", tightness: 0.9 },
      { scheduleId: "b", unit: "ICU", tightness: 0.9 },
      { scheduleId: "c", unit: "ER", tightness: 1.2 },
      { scheduleId: "d", unit: "OB", tightness: Number.POSITIVE_INFINITY },
    ]).map((m) => m.unit);
    expect(order).toEqual(["OB", "ER", "ICU", "Med-Surg"]);
  });

  it("on the sample: the group for the Med-Surg draft holds both drafts, the tighter unit first", async () => {
    const { medSurgId, icuId } = await sampleWithDrafts();
    const { groupForSchedule, loadUnitTightness } =
      await import("@/lib/engine/scheduler/group");
    const group = groupForSchedule(medSurgId);
    expect(group.map((m) => m.scheduleId).sort()).toEqual(
      [medSurgId, icuId].sort(),
    );
    // The same group from either schedule, in the same order.
    expect(groupForSchedule(icuId).map((m) => m.scheduleId)).toEqual(
      group.map((m) => m.scheduleId),
    );
    const medSurg = loadUnitTightness("Med-Surg");
    const icu = loadUnitTightness("ICU");
    console.log(
      `[generate-all] tightness Med-Surg ${medSurg.needHours} need h / ${medSurg.capacityHours} contract h = ${medSurg.tightness.toFixed(4)}; ICU ${icu.needHours} / ${icu.capacityHours} = ${icu.tightness.toFixed(4)}; order ${group.map((m) => m.unit).join(" then ")}`,
    );
    expect(medSurg.tightness).not.toBe(icu.tightness);
    const tighter = medSurg.tightness > icu.tightness ? "Med-Surg" : "ICU";
    expect(group[0].unit).toBe(tighter);
    expect(group[0].tightness).toBeGreaterThan(group[1].tightness);
    // Hand check of the sample's grid: Normal Census mixes, 12-hour shifts,
    // day and night, seven days: Med-Surg 5 + 4 places, ICU 2 + 2.
    expect(medSurg.needHours).toBe((5 + 4) * 12 * 7);
    expect(icu.needHours).toBe((2 + 2) * 12 * 7);
  });

  it("a hospital with one unit's draft has a group of one", async () => {
    await importWorkbook(buildSampleWorkbook(TODAY));
    const icuId = await createScheduleForUnit("ICU", PERIOD);
    const { groupForSchedule } = await import("@/lib/engine/scheduler/group");
    expect(groupForSchedule(icuId).map((m) => m.unit)).toEqual(["ICU"]);
    const route = await import("@/app/api/scenarios/generate/group/route");
    const res = await route.GET(
      new Request(
        `http://localhost/api/scenarios/generate/group?scheduleId=${icuId}`,
      ),
    );
    const body = await res.json();
    expect(body.members).toHaveLength(1);
  });
});

describe("a group run", () => {
  it("generates both units, the second after the first, and everything the two-unit tests assert holds", async () => {
    const { importBody, medSurgId, icuId } = await sampleWithDrafts();
    const group = await import("@/lib/engine/scheduler/group");
    const members = group.groupForSchedule(medSurgId);
    const jobs = await Promise.all(
      members.map(async (m) => ({
        scheduleId: m.scheduleId,
        jobId: await createJob(m.scheduleId),
      })),
    );

    // At the start of each member's turn: how many assignments each member holds.
    const { db } = await import("@/db");
    const { assignment } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const seenAtStart: Record<string, Record<string, number>> = {};
    const phases: string[] = [];
    group.__setGroupTestHooks({
      onPhase: (e) => {
        phases.push(`${e.phase} ${e.scheduleId}`);
        if (e.phase !== "start") return;
        const counts: Record<string, number> = {};
        for (const m of members)
          counts[m.scheduleId] = db
            .select()
            .from(assignment)
            .where(eq(assignment.scheduleId, m.scheduleId))
            .all().length;
        seenAtStart[e.scheduleId] = counts;
      },
    });

    const started = performance.now();
    const outcomes = await group.runGenerationGroup(jobs, { seed: 1 });
    const groupSeconds = (performance.now() - started) / 1000;

    expect(outcomes.map((o) => [o.scheduleId, o.status])).toEqual(
      members.map((m) => [m.scheduleId, "completed"]),
    );
    // Behaviour 7: the sentence itself (the group GET decides which units get it).
    expect(group.EARLIER_UNIT_NOTE).toBe(
      "Its other options were made before the later units were generated; applying one re-checks it against them.",
    );

    // Order of work, and each member's context built after the one before it was written.
    expect(phases).toEqual([
      `start ${members[0].scheduleId}`,
      `end ${members[0].scheduleId}`,
      `start ${members[1].scheduleId}`,
      `end ${members[1].scheduleId}`,
    ]);
    expect(seenAtStart[members[0].scheduleId][members[0].scheduleId]).toBe(0);
    expect(
      seenAtStart[members[1].scheduleId][members[0].scheduleId],
      "the first member's assignments exist when the second starts",
    ).toBeGreaterThan(0);

    // Both schedules complete, with their two rows (Fairness and Cost), and consistent together.
    for (const id of [medSurgId, icuId])
      expect(await scenarioNames(id)).toHaveLength(2);
    const runs = {} as Record<UnitName, Generated>;
    for (const m of members)
      runs[m.unit as UnitName] = await readGenerated(
        m.unit,
        1,
        m.scheduleId,
        importBody as ImportBody,
        jobs.find((j) => j.scheduleId === m.scheduleId)!.jobId,
      );
    await checkTogether(
      runs,
      `group ${members.map((m) => m.unit).join(" then ")}`,
    );
    console.log(
      `[generate-all] group of ${members.length} generated in ${groupSeconds.toFixed(1)} s; per member: ${jobs
        .map(
          (j) => `${members.find((m) => m.scheduleId === j.scheduleId)!.unit}`,
        )
        .join(", ")}`,
    );

    // The group's list read back through the API: the sentence for the first only.
    const route = await import("@/app/api/scenarios/generate/group/route");
    const res = await route.GET(
      new Request(
        `http://localhost/api/scenarios/generate/group?scheduleId=${medSurgId}`,
      ),
    );
    const body = await res.json();
    expect(body.members.map((m: { note: string | null }) => m.note)).toEqual([
      group.EARLIER_UNIT_NOTE,
      null,
    ]);
    expect(
      body.members.map((m: { job: { status: string } }) => m.job.status),
    ).toEqual(["completed", "completed"]);
  });

  it("does not regenerate a published ICU schedule of the same dates, and Med-Surg works around it", async () => {
    const { medSurgId, icuId } = await sampleWithDrafts();
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const sched = await import("@/lib/engine/scheduler");
    const { buildTargets } = await import("@/lib/engine/scheduler/contract");
    const group = await import("@/lib/engine/scheduler/group");

    const people = new Map(
      db
        .select()
        .from(s.staff)
        .all()
        .map((p) => [`${p.firstName} ${p.lastName}`, p]),
    );
    const kevin = people.get("Kevin Turner")!;
    const tiffany = people.get("Tiffany Ross")!;
    const targetsBefore = buildTargets(sched.buildSchedulerContext(medSurgId));

    // ICU shifts put on two cross-trained nurses by hand, then published.
    const icuShifts = db
      .select({
        id: s.shift.id,
        date: s.shift.date,
        shiftType: s.shiftDefinition.shiftType,
      })
      .from(s.shift)
      .innerJoin(
        s.shiftDefinition,
        eq(s.shift.shiftDefinitionId, s.shiftDefinition.id),
      )
      .where(eq(s.shift.scheduleId, icuId))
      .all();
    const pick = (type: string, dates: string[]) =>
      dates.map(
        (d) => icuShifts.find((x) => x.date === d && x.shiftType === type)!.id,
      );
    const plan: [typeof kevin, string[]][] = [
      [kevin, pick("night", ["2026-11-30", "2026-12-01", "2026-12-02"])],
      [tiffany, pick("day", ["2026-12-07", "2026-12-08", "2026-12-09"])],
    ];
    const assignmentsRoute =
      await import("@/app/api/schedules/[id]/assignments/route");
    for (const [person, shiftIds] of plan)
      for (const shiftId of shiftIds) {
        const res = await assignmentsRoute.POST(
          new Request(`http://localhost/api/schedules/${icuId}/assignments`, {
            method: "POST",
            body: JSON.stringify({ shiftId, staffId: person.id }),
          }),
          { params: Promise.resolve({ id: icuId }) },
        );
        expect(res.status).toBe(201);
      }
    db.update(s.schedule)
      .set({ status: "published", publishedAt: new Date().toISOString() })
      .where(eq(s.schedule.id, icuId))
      .run();
    const icuBefore = await assignmentRows(icuId);
    expect(icuBefore).toHaveLength(6);

    // The published ICU is not a member; the group is Med-Surg alone.
    const members = group.groupForSchedule(medSurgId);
    expect(members.map((m) => m.unit)).toEqual(["Med-Surg"]);
    const jobs = [{ scheduleId: medSurgId, jobId: await createJob(medSurgId) }];
    const outcomes = await group.runGenerationGroup(jobs, { seed: 1 });
    expect(outcomes.map((o) => o.status)).toEqual(["completed"]);

    expect(
      await assignmentRows(icuId),
      "the published ICU rows are byte for byte unchanged",
    ).toEqual(icuBefore);
    expect(await scenarioNames(icuId)).toEqual([]);

    // Med-Surg worked around the ICU hours: each nurse's Med-Surg hours stay within
    // the target reduced by the 36 hours she holds there.
    const targetsAfter = buildTargets(sched.buildSchedulerContext(medSurgId));
    const medSurgRows = await assignmentRows(medSurgId);
    for (const person of [kevin, tiffany]) {
      expect(targetsAfter.get(person.id)).toBe(
        targetsBefore.get(person.id)! - 36,
      );
      const hours = medSurgRows
        .filter((a) => a.staffId === person.id)
        .reduce(
          (n, a) =>
            n +
            (db
              .select({ h: s.shiftDefinition.durationHours })
              .from(s.shift)
              .innerJoin(
                s.shiftDefinition,
                eq(s.shift.shiftDefinitionId, s.shiftDefinition.id),
              )
              .where(eq(s.shift.id, a.shiftId))
              .get()?.h ?? 0),
          0,
        );
      expect
        .soft(
          hours,
          `${person.lastName}'s Med-Surg hours within the reduced target`,
        )
        .toBeLessThanOrEqual(targetsAfter.get(person.id)!);
    }
    const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
    expect(
      evaluateSchedule(medSurgId).hardViolations.map(
        (v) => `${v.ruleId} ${v.description}`,
      ),
    ).toEqual([]);
  });

  it("does not touch a draft with different dates", async () => {
    const { medSurgId, icuId } = await sampleWithDrafts();
    const otherId = await createScheduleForUnit("ICU", OTHER_PERIOD);
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    // Something on it, by hand, so "untouched" means something.
    const shiftRow = db
      .select()
      .from(s.shift)
      .where(eq(s.shift.scheduleId, otherId))
      .all()[0];
    const nurse = db
      .select()
      .from(s.staff)
      .where(eq(s.staff.homeUnit, "ICU"))
      .all()[0];
    const route = await import("@/app/api/schedules/[id]/assignments/route");
    const res = await route.POST(
      new Request(`http://localhost/api/schedules/${otherId}/assignments`, {
        method: "POST",
        body: JSON.stringify({ shiftId: shiftRow.id, staffId: nurse.id }),
      }),
      { params: Promise.resolve({ id: otherId }) },
    );
    expect(res.status).toBe(201);
    const before = await assignmentRows(otherId);
    expect(before).toHaveLength(1);

    const group = await import("@/lib/engine/scheduler/group");
    const members = group.groupForSchedule(medSurgId);
    expect(members.map((m) => m.scheduleId)).not.toContain(otherId);
    expect(members).toHaveLength(2);
    expect(group.groupForSchedule(otherId).map((m) => m.scheduleId)).toEqual([
      otherId,
    ]);

    const jobs = await Promise.all(
      members.map(async (m) => ({
        scheduleId: m.scheduleId,
        jobId: await createJob(m.scheduleId),
      })),
    );
    await group.runGenerationGroup(jobs, { seed: 1 });
    expect(await assignmentRows(otherId)).toEqual(before);
    expect(await scenarioNames(otherId)).toEqual([]);
    expect(await scenarioNames(icuId)).toHaveLength(2);
  });

  it("reports a failing member and still finishes the others", async () => {
    const { medSurgId } = await sampleWithDrafts();
    const group = await import("@/lib/engine/scheduler/group");
    const members = group.groupForSchedule(medSurgId);
    const jobs = await Promise.all(
      members.map(async (m) => ({
        scheduleId: m.scheduleId,
        jobId: await createJob(m.scheduleId),
      })),
    );
    // The first member's job throws as soon as it starts; the data is intact.
    group.__setGroupTestHooks({ failFor: [members[0].scheduleId] });
    const outcomes = await group.runGenerationGroup(jobs, { seed: 1 });

    expect(outcomes[0].status).toBe("failed");
    expect(outcomes[0].error).toBe(GENERATION_FAILED);
    expect(outcomes[1].status).toBe("completed");
    const failedJob = await jobRow(jobs[0].jobId);
    expect(failedJob.status).toBe("failed");
    expect(failedJob.error).toBe(GENERATION_FAILED);
    expect(await scenarioNames(members[1].scheduleId)).toHaveLength(2);
    expect(await scenarioNames(members[0].scheduleId)).toEqual([]);

    // The group's list, as the page reads it, says which one failed.
    const route = await import("@/app/api/scenarios/generate/group/route");
    const body = await (
      await route.GET(
        new Request(
          `http://localhost/api/scenarios/generate/group?scheduleId=${medSurgId}`,
        ),
      )
    ).json();
    expect(body.members[0].job.status).toBe("failed");
    // In plain words, as in the job row; the raw error is in the server log only.
    expect(body.members[0].job.error).toBe(
      "The schedule could not be generated. Nothing was changed. Generate again.",
    );
  });
});

describe("the generation lock", () => {
  it("a single-unit job started while a group run is in flight waits its turn: the two never overlap, and every schedule ends complete", async () => {
    const { medSurgId, icuId } = await sampleWithDrafts();
    const otherIcuId = await createScheduleForUnit("ICU", OTHER_PERIOD);
    const group = await import("@/lib/engine/scheduler/group");
    const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
    const members = group.groupForSchedule(medSurgId);
    const jobs = await Promise.all(
      members.map(async (m) => ({
        scheduleId: m.scheduleId,
        jobId: await createJob(m.scheduleId),
      })),
    );
    const singleJobId = await createJob(otherIcuId);
    const { db } = await import("@/db");
    const { generationJob } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");

    const events: string[] = [];
    let singleRun: Promise<void> | undefined;
    let waitingPhase: string | null | undefined;
    let waitingStatus: string | undefined;
    group.__setGroupTestHooks({
      onPhase: (e) => {
        events.push(`${e.phase} ${e.scheduleId}`);
        // The first group member has just started: now a single-unit ICU job asks.
        if (e.phase === "start" && !singleRun) {
          singleRun = runGenerationJob(singleJobId, otherIcuId, { seed: 1 });
          // runGenerationJob ran synchronously up to its wait: read its status now.
          const row = db
            .select()
            .from(generationJob)
            .where(eq(generationJob.id, singleJobId))
            .get()!;
          waitingPhase = row.currentPhase;
          waitingStatus = row.status;
        }
      },
    });
    const running = group.runGenerationGroup(jobs, { seed: 1 });
    await running;
    await singleRun;
    expect(singleRun, "the single job asked while the group ran").toBeDefined();
    expect(waitingStatus).toBe("pending");
    expect(waitingPhase).toBe(group.WAITING_PHASE);
    expect(group.WAITING_PHASE.toLowerCase()).toBe(
      "waiting for another generation to finish",
    );

    // Never two at once: every start is followed by its own end before the next start.
    expect(events).toHaveLength(6);
    for (let i = 0; i < events.length; i += 2) {
      const [startPhase, startId] = events[i].split(" ");
      const [endPhase, endId] = events[i + 1].split(" ");
      expect([startPhase, endPhase]).toEqual(["start", "end"]);
      expect(endId, `job ${i / 2} ends before another starts`).toBe(startId);
    }
    expect(new Set(events.map((e) => e.split(" ")[1]))).toEqual(
      new Set([...jobs.map((j) => j.scheduleId), otherIcuId]),
    );

    // Every schedule complete and consistent.
    for (const id of [medSurgId, icuId, otherIcuId]) {
      expect(await scenarioNames(id)).toHaveLength(2);
      expect((await assignmentRows(id)).length).toBeGreaterThan(0);
    }
    for (const j of [...jobs.map((x) => x.jobId), singleJobId]) {
      const row = await jobRow(j);
      expect(row.error).toBeNull();
      expect(row.status).toBe("completed");
    }
    const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
    for (const id of [medSurgId, icuId, otherIcuId])
      expect(
        evaluateSchedule(id).hardViolations.map(
          (v) => `${v.ruleId} ${v.description}`,
        ),
        `compliance of ${id}`,
      ).toEqual([]);
  });

  it("is released when a job fails, so the next one runs", async () => {
    const { medSurgId, icuId } = await sampleWithDrafts();
    const group = await import("@/lib/engine/scheduler/group");
    const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
    group.__setGroupTestHooks({ failFor: [medSurgId] });
    const failing = await createJob(medSurgId);
    const next = await createJob(icuId);
    const first = runGenerationJob(failing, medSurgId, { seed: 1 });
    const second = runGenerationJob(next, icuId, { seed: 1 });
    await Promise.all([first, second]);
    expect((await jobRow(failing)).status).toBe("failed");
    expect((await jobRow(next)).status).toBe("completed");
  });
});

describe("the generate route with allUnits", () => {
  const post = async (body: unknown) => {
    const route = await import("@/app/api/scenarios/generate/route");
    return route.POST(
      new Request("http://localhost/api/scenarios/generate", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    );
  };

  it("creates one job per member, tightest first; starting the group again starts nothing; a member with a running job is skipped", async () => {
    const { medSurgId, icuId } = await sampleWithDrafts();
    // Job rows are stamped with the database's real clock, and the route reclaims
    // a job older than ten minutes by comparing it with Date.now(): from here on
    // the clock is real, so a job made now is not mistaken for a stuck one.
    vi.useRealTimers();
    const group = await import("@/lib/engine/scheduler/group");
    const order = group.groupForSchedule(medSurgId);

    // The ICU already has a job running (made by hand, as another browser tab would).
    const running = await createJob(icuId);
    {
      const { db } = await import("@/db");
      const { generationJob } = await import("@/db/schema");
      const { eq } = await import("drizzle-orm");
      db.update(generationJob)
        .set({ status: "running", startedAt: new Date().toISOString() })
        .where(eq(generationJob.id, running))
        .run();
    }
    const res = await post({ scheduleId: medSurgId, allUnits: true });
    expect(res.status).toBe(200);
    // Right away, before the group has started: its job reads "waiting".
    {
      const { db } = await import("@/db");
      const { generationJob } = await import("@/db/schema");
      const { eq } = await import("drizzle-orm");
      const queued = db
        .select()
        .from(generationJob)
        .where(eq(generationJob.scheduleId, medSurgId))
        .all();
      expect(queued.map((j) => [j.status, j.currentPhase])).toEqual([
        ["pending", group.WAITING_PHASE],
      ]);
    }
    const body = await res.json();
    expect(
      body.group.map((g: { unit: string }) => g.unit),
      "members in tightness order",
    ).toEqual(order.map((m) => m.unit));
    const icu = body.group.find((g: { unit: string }) => g.unit === "ICU");
    const medSurg = body.group.find(
      (g: { unit: string }) => g.unit === "Med-Surg",
    );
    expect(icu).toMatchObject({
      scheduleId: icuId,
      jobId: null,
      alreadyRunning: true,
    });
    expect(medSurg.alreadyRunning).toBe(false);
    expect(typeof medSurg.jobId).toBe("string");

    // Starting it again while Med-Surg's job is pending or running starts no second job.
    const again = await (
      await post({ scheduleId: icuId, allUnits: true })
    ).json();
    expect(
      again.group.map(
        (g: { jobId: string | null; alreadyRunning: boolean }) => [
          g.jobId,
          g.alreadyRunning,
        ],
      ),
    ).toEqual(order.map(() => [null, true]));
    const { db } = await import("@/db");
    const { generationJob } = await import("@/db/schema");
    expect(db.select().from(generationJob).all()).toHaveLength(2);

    // The Med-Surg job runs to completion on its own.
    await waitFor(async () => {
      const row = await jobRow(medSurg.jobId);
      return row.status === "completed" || row.status === "failed"
        ? row
        : undefined;
    }, "the Med-Surg job");
    expect((await jobRow(medSurg.jobId)).status).toBe("completed");
    expect(await scenarioNames(medSurgId)).toHaveLength(2);
    expect(await scenarioNames(icuId)).toEqual([]);
    void running;
  });

  it("a member with nobody to schedule gets no job and says why; the other members run; 422 only when no member can be generated", async () => {
    const { medSurgId, icuId } = await sampleWithDrafts();
    vi.useRealTimers();
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    db.update(s.staff)
      .set({ isActive: false })
      .where(eq(s.staff.homeUnit, "ICU"))
      .run();
    const res = await post({ scheduleId: medSurgId, allUnits: true });
    expect(res.status).toBe(200);
    const body = await res.json();
    const icu = body.group.find((g: { unit: string }) => g.unit === "ICU");
    const medSurg = body.group.find(
      (g: { unit: string }) => g.unit === "Med-Surg",
    );
    expect(icu).toMatchObject({
      scheduleId: icuId,
      jobId: null,
      alreadyRunning: false,
      skipped: "ICU has no staff who can work there.",
    });
    expect(medSurg.skipped).toBeNull();
    expect(typeof medSurg.jobId).toBe("string");
    expect(db.select().from(s.generationJob).all()).toHaveLength(1);

    // The group status says the same, for the page's list.
    const groupRoute = await import("@/app/api/scenarios/generate/group/route");
    const status = await (
      await groupRoute.GET(
        new Request(
          `http://localhost/api/scenarios/generate/group?scheduleId=${medSurgId}`,
        ),
      )
    ).json();
    expect(
      status.members.find((m: { unit: string }) => m.unit === "ICU").skipped,
    ).toBe("ICU has no staff who can work there.");

    await waitFor(async () => {
      const row = await jobRow(medSurg.jobId);
      return row.status === "completed" || row.status === "failed"
        ? row
        : undefined;
    }, "the Med-Surg job");
    expect((await jobRow(medSurg.jobId)).status).toBe("completed");
    expect(await scenarioNames(icuId)).toEqual([]);
  });

  it("answers 422 naming every unit, and creates no job, when no member can be generated", async () => {
    const { medSurgId } = await sampleWithDrafts();
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    db.update(s.staff).set({ isActive: false }).run();
    const res = await post({ scheduleId: medSurgId, allUnits: true });
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toContain("ICU has no staff who can work there.");
    expect(body.error).toContain("Med-Surg has no staff who can work there.");
    expect(db.select().from(s.generationJob).all()).toHaveLength(0);
  });

  it("a member with no shifts is skipped with the no-shifts text", async () => {
    const { medSurgId, icuId } = await sampleWithDrafts();
    vi.useRealTimers();
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    db.delete(s.shift).where(eq(s.shift.scheduleId, icuId)).run();
    const res = await post({ scheduleId: medSurgId, allUnits: true });
    expect(res.status).toBe(200);
    const body = await res.json();
    const icu = body.group.find((g: { unit: string }) => g.unit === "ICU");
    expect(icu.jobId).toBeNull();
    expect(icu.skipped).toMatch(/no shifts yet/i);
    const medSurg = body.group.find(
      (g: { unit: string }) => g.unit === "Med-Surg",
    );
    await waitFor(async () => {
      const row = await jobRow(medSurg.jobId);
      return row.status === "completed" || row.status === "failed"
        ? row
        : undefined;
    }, "the Med-Surg job");
  });

  it("refuses a published schedule as before", async () => {
    const { medSurgId } = await sampleWithDrafts();
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    db.update(s.schedule)
      .set({ status: "published" })
      .where(eq(s.schedule.id, medSurgId))
      .run();
    const res = await post({ scheduleId: medSurgId, allUnits: true });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(
      "Only a draft schedule can be generated. Unpublish it first.",
    );
  });
});

describe("a float-pool nurse who is home staff of both units", () => {
  /**
   * The sample with Tiffany Ross and Kevin Turner made float-pool nurses (no
   * home unit, trained for both units): each belongs to both units and has a
   * target in each. Generates the two units in `order` (tightest first is what
   * the group does) and returns what each of them holds in each unit.
   */
  async function floatHours(order: UnitName[]) {
    const importBody = await importWorkbook(buildSampleWorkbook(TODAY));
    expect(importBody.warnings).toEqual([]);
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const names = ["Tiffany Ross", "Kevin Turner"];
    const floats = db
      .select()
      .from(s.staff)
      .all()
      .filter((p) => names.includes(`${p.firstName} ${p.lastName}`));
    expect(floats).toHaveLength(2);
    for (const p of floats)
      db.update(s.staff)
        .set({ homeUnit: null, crossTrainedUnits: ["Med-Surg", "ICU"] })
        .where(eq(s.staff.id, p.id))
        .run();

    const ids: Record<string, string> = {};
    for (const unit of order)
      ids[unit] = await createScheduleForUnit(unit, PERIOD);
    const group = await import("@/lib/engine/scheduler/group");
    const members = order.map((u) => ({
      scheduleId: ids[u],
      jobId: "",
    }));
    for (const m of members) m.jobId = await createJob(m.scheduleId);
    const outcomes = await group.runGenerationGroup(members, { seed: 1 });
    expect(outcomes.map((o) => o.status)).toEqual(order.map(() => "completed"));

    const hours = (scheduleId: string, staffId: string) =>
      db
        .select({
          h: s.shiftDefinition.durationHours,
          staffId: s.assignment.staffId,
        })
        .from(s.assignment)
        .innerJoin(s.shift, eq(s.assignment.shiftId, s.shift.id))
        .innerJoin(
          s.shiftDefinition,
          eq(s.shift.shiftDefinitionId, s.shiftDefinition.id),
        )
        .where(eq(s.assignment.scheduleId, scheduleId))
        .all()
        .filter((r) => r.staffId === staffId)
        .reduce((n, r) => n + r.h, 0);
    const lines = floats.map(
      (p) =>
        `${p.firstName} ${p.lastName}: ${order.map((u) => `${u} ${hours(ids[u], p.id)} h`).join(", ")}`,
    );
    // Consistent across the two schedules.
    const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
    for (const u of order)
      expect(
        evaluateSchedule(ids[u]).hardViolations.map(
          (v) => `${v.ruleId} ${v.description}`,
        ),
        `${u} compliance`,
      ).toEqual([]);
    return lines;
  }

  it("tightest first (Med-Surg, then ICU): who gets her hours", async () => {
    const lines = await floatHours(["Med-Surg", "ICU"]);
    console.log(
      `[generate-all] float nurses, Med-Surg first: ${lines.join(" | ")}`,
    );
  });

  it("the other way round (ICU, then Med-Surg): who gets her hours", async () => {
    const lines = await floatHours(["ICU", "Med-Surg"]);
    console.log(`[generate-all] float nurses, ICU first: ${lines.join(" | ")}`);
  });
});

describe("a waiting job re-checks before it runs", () => {
  /** A group's jobs for both units' drafts (tightest first), and the hand assignment on the second. */
  async function queuedPair() {
    const { medSurgId } = await sampleWithDrafts();
    const group = await import("@/lib/engine/scheduler/group");
    const members = group.groupForSchedule(medSurgId);
    // One hand assignment on the second member, so "untouched" means something.
    // Made before the jobs exist: while a job is pending the assignment route
    // refuses changes (409), which is the behaviour under test elsewhere.
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const second = members[1];
    const shiftRow = db
      .select()
      .from(s.shift)
      .where(eq(s.shift.scheduleId, second.scheduleId))
      .all()[0];
    const nurse = db
      .select()
      .from(s.staff)
      .where(eq(s.staff.homeUnit, second.unit))
      .all()[0];
    const assignmentsRoute =
      await import("@/app/api/schedules/[id]/assignments/route");
    const res = await assignmentsRoute.POST(
      new Request(
        `http://localhost/api/schedules/${second.scheduleId}/assignments`,
        {
          method: "POST",
          body: JSON.stringify({ shiftId: shiftRow.id, staffId: nurse.id }),
        },
      ),
      { params: Promise.resolve({ id: second.scheduleId }) },
    );
    expect(res.status).toBe(201);
    const before = await assignmentRows(second.scheduleId);
    expect(before).toHaveLength(1);
    const jobs = await Promise.all(
      members.map(async (m) => ({
        scheduleId: m.scheduleId,
        jobId: await createJob(m.scheduleId),
      })),
    );
    return { group, members, jobs, before, db, s, eq };
  }

  // The app refuses to publish a schedule while a job waits for it (409, tested
  // below); these write to the database directly. Before the run starts the
  // draft is untouched; once it has started, the draft was cleared (1.40.1).
  const CLEARED = " Its earlier draft was cleared when this run started.";
  const WHEN = [
    { when: "before the run starts", during: false },
    { when: "while the first unit is generated", during: true },
  ];

  it.each(WHEN)(
    "the schedule is published while the job is queued, $when: nothing is generated, the job fails with the reason, the other member completes",
    async ({ during }) => {
      const { group, members, jobs, before, db, s, eq } = await queuedPair();
      const publish = () =>
        db
          .update(s.schedule)
          .set({ status: "published" })
          .where(eq(s.schedule.id, members[1].scheduleId))
          .run();
      if (!during) publish();
      const events: string[] = [];
      group.__setGroupTestHooks({
        onPhase: (e) => {
          events.push(`${e.phase} ${e.scheduleId}`);
          if (
            during &&
            e.phase === "start" &&
            e.scheduleId === members[0].scheduleId
          )
            publish();
        },
      });
      const outcomes = await group.runGenerationGroup(jobs, { seed: 1 });

      const reason = `Not generated: the schedule was published while this job was waiting.${during ? CLEARED : ""}`;
      expect(outcomes[0].status).toBe("completed");
      expect(outcomes[1].status).toBe("failed");
      expect(outcomes[1].error).toBe(reason);
      expect(events, "the second job never started").toEqual([
        `start ${members[0].scheduleId}`,
        `end ${members[0].scheduleId}`,
      ]);
      expect(await assignmentRows(members[1].scheduleId)).toEqual(
        during ? [] : before,
      );
      expect(await scenarioNames(members[1].scheduleId)).toEqual([]);
      expect(
        db
          .select()
          .from(s.schedule)
          .where(eq(s.schedule.id, members[1].scheduleId))
          .get()?.status,
      ).toBe("published");
      const row = await jobRow(jobs[1].jobId);
      expect(row.status).toBe("failed");
      expect(row.error).toBe(reason);
      expect(row.currentPhase).toBe(reason);
    },
  );

  it.each(WHEN)(
    "a job replaced (reclaimed) while it was queued, $when, does not run when its turn comes",
    async ({ during }) => {
      const { group, members, jobs, before, db, s, eq } = await queuedPair();
      const reclaim = () =>
        db
          .update(s.generationJob)
          .set({
            status: "failed",
            error:
              "Reclaimed: generation did not complete (process restarted?)",
          })
          .where(eq(s.generationJob.id, jobs[1].jobId))
          .run();
      if (!during) reclaim();
      const events: string[] = [];
      group.__setGroupTestHooks({
        onPhase: (e) => {
          events.push(`${e.phase} ${e.scheduleId}`);
          if (
            during &&
            e.phase === "start" &&
            e.scheduleId === members[0].scheduleId
          )
            reclaim();
        },
      });
      const outcomes = await group.runGenerationGroup(jobs, { seed: 1 });

      expect(outcomes[1].status).toBe("failed");
      expect(events).toEqual([
        `start ${members[0].scheduleId}`,
        `end ${members[0].scheduleId}`,
      ]);
      expect(await assignmentRows(members[1].scheduleId)).toEqual(
        during ? [] : before,
      );
      // The row keeps what it said (it was not pending, so it is not rewritten).
      expect((await jobRow(jobs[1].jobId)).error).toContain("Reclaimed");
    },
  );

  it("a deleted schedule's job does not run either", async () => {
    const { group, members, jobs, db, s, eq } = await queuedPair();
    group.__setGroupTestHooks({
      onPhase: (e) => {
        if (e.phase === "start" && e.scheduleId === members[0].scheduleId)
          db.delete(s.schedule)
            .where(eq(s.schedule.id, members[1].scheduleId))
            .run();
      },
    });
    const outcomes = await group.runGenerationGroup(jobs, { seed: 1 });
    expect(outcomes[0].status).toBe("completed");
    expect(outcomes[1].status).toBe("failed");
  });

  it("a queued job older than ten minutes is not reclaimed; one this process does not know is", async () => {
    const { medSurgId } = await sampleWithDrafts();
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const status = await import("@/lib/schedules/generation-status");
    const jobId = await createJob(medSurgId);
    const longAgo = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    db.update(s.generationJob)
      .set({ startedAt: longAgo })
      .where(eq(s.generationJob.id, jobId))
      .run();

    // Known to be queued: still the active job, still pending, and the route says so.
    status.markJobQueued(jobId);
    expect(status.reclaimStuckAndFindActiveJob(medSurgId)?.id).toBe(jobId);
    expect(status.generationInProgress(medSurgId)).toBe(true);
    const route = await import("@/app/api/scenarios/generate/route");
    const res = await route.POST(
      new Request("http://localhost/api/scenarios/generate", {
        method: "POST",
        body: JSON.stringify({ scheduleId: medSurgId }),
      }),
    );
    expect(res.status).toBe(409);
    expect((await res.json()).jobId).toBe(jobId);
    expect((await jobRow(jobId)).status).toBe("pending");

    // Not known (the process restarted): stuck, so it is reclaimed.
    status.unmarkJobQueued(jobId);
    expect(status.generationInProgress(medSurgId)).toBe(false);
    expect(status.reclaimStuckAndFindActiveJob(medSurgId)).toBeUndefined();
    expect((await jobRow(jobId)).status).toBe("failed");
  });
});

describe("the generation lock when onWait throws", () => {
  it("the next job still waits for the holder before it", async () => {
    const { withGenerationLock } = await import("@/lib/engine/scheduler/group");
    const order: string[] = [];
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const a = withGenerationLock(async () => {
      order.push("a start");
      await gate;
      order.push("a end");
    });
    const b = withGenerationLock(
      async () => {
        order.push("b start");
        order.push("b end");
      },
      () => {
        throw new Error("onWait failed");
      },
    );
    const c = withGenerationLock(async () => {
      order.push("c start");
      order.push("c end");
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(order, "b and c wait while a holds the lock").toEqual(["a start"]);
    open();
    await Promise.all([a, b, c]);
    expect(order).toEqual([
      "a start",
      "a end",
      "b start",
      "b end",
      "c start",
      "c end",
    ]);
  });
});

describe("nothing changes a schedule while it is being generated", () => {
  const MESSAGE =
    "A schedule is being generated for this unit. Try again when it finishes.";

  async function generated() {
    const importBody = await importWorkbook(buildSampleWorkbook(TODAY));
    expect(importBody.warnings).toEqual([]);
    const scheduleId = await createScheduleForUnit("Med-Surg", PERIOD);
    const group = await import("@/lib/engine/scheduler/group");
    const jobId = await createJob(scheduleId);
    const outcomes = await group.runGenerationGroup([{ scheduleId, jobId }], {
      seed: 1,
    });
    expect(outcomes[0].status).toBe("completed");
    return scheduleId;
  }

  const req = (
    method: string,
    body?: unknown,
    url = "http://localhost/api/x",
  ) =>
    new Request(url, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  it("each route that would change it answers 409 while a job is pending or running, and works again once the job is completed or failed", async () => {
    const scheduleId = await generated();
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");

    const rows = await assignmentRows(scheduleId);
    const target = rows[0];
    // The one that is removed: nothing refers to it.
    const removable = rows[rows.length - 1];
    // A shift and a nurse the rules let onto it: adding asks them (1.34.2).
    const { addRefusal } = await import("@/lib/schedules/add-window");
    const nurses = db
      .select()
      .from(s.staff)
      .where(eq(s.staff.homeUnit, "Med-Surg"))
      .all();
    const [spare, nurse] = db
      .select()
      .from(s.shift)
      .where(eq(s.shift.scheduleId, scheduleId))
      .all()
      .flatMap((sh) => {
        const held = rows.filter((r) => r.shiftId === sh.id);
        const free = nurses.find(
          (p) =>
            !held.some((r) => r.staffId === p.id) &&
            addRefusal(scheduleId, sh.id, p.id) === null,
        );
        return free ? [[sh, free] as const] : [];
      })[0];
    const scenarioRow = db
      .select()
      .from(s.scenario)
      .where(eq(s.scenario.scheduleId, scheduleId))
      .all()
      .find((x) => x.status !== "selected")!;
    const calloutRow = db
      .insert(s.callout)
      .values({
        assignmentId: target.id,
        staffId: target.staffId,
        shiftId: target.shiftId,
        reason: "sick",
      })
      .returning()
      .get();
    const openA = db
      .insert(s.openShift)
      .values({
        shiftId: target.shiftId,
        originalStaffId: target.staffId,
        reason: "callout",
      })
      .returning()
      .get();
    const openB = db
      .insert(s.openShift)
      .values({
        shiftId: target.shiftId,
        originalStaffId: target.staffId,
        reason: "callout",
      })
      .returning()
      .get();

    const assignments =
      await import("@/app/api/schedules/[id]/assignments/route");
    const calloutRoute = await import("@/app/api/callouts/[id]/route");
    const openRoute = await import("@/app/api/open-shifts/[id]/route");
    const scenarioRoute = await import("@/app/api/scenarios/[id]/route");
    const scheduleRoute = await import("@/app/api/schedules/[id]/route");
    const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

    const calls: [string, () => Promise<Response>][] = [
      [
        "add an assignment",
        () =>
          assignments.POST(
            req("POST", { shiftId: spare.id, staffId: nurse.id }),
            idParams(scheduleId),
          ),
      ],
      [
        "remove an assignment",
        () =>
          assignments.DELETE(
            req(
              "DELETE",
              undefined,
              `http://localhost/api/x?assignmentId=${removable.id}`,
            ),
          ),
      ],
      [
        "fill a callout",
        () =>
          calloutRoute.PUT(
            req("PUT", { replacementStaffId: nurse.id }),
            idParams(calloutRow.id),
          ),
      ],
      [
        "approve an open-shift candidate",
        () =>
          openRoute.PUT(
            req("PUT", { action: "approve", selectedStaffId: nurse.id }),
            idParams(openA.id),
          ),
      ],
      [
        "fill an open shift",
        () =>
          openRoute.PUT(
            req("PUT", { action: "fill", filledByStaffId: nurse.id }),
            idParams(openB.id),
          ),
      ],
      [
        "apply a variant",
        () =>
          scenarioRoute.PUT(
            req("PUT", { action: "apply" }),
            idParams(scenarioRow.id),
          ),
      ],
      [
        "publish",
        () =>
          scheduleRoute.PUT(
            req("PUT", { status: "published" }),
            idParams(scheduleId),
          ),
      ],
    ];

    const pending = await createJob(scheduleId);
    db.update(s.generationJob)
      .set({ startedAt: new Date().toISOString() })
      .where(eq(s.generationJob.id, pending))
      .run();
    const before = await assignmentRows(scheduleId);
    for (const status of ["pending", "running"] as const) {
      db.update(s.generationJob)
        .set({ status })
        .where(eq(s.generationJob.id, pending))
        .run();
      for (const [what, call] of calls) {
        const res = await call();
        expect(res.status, `${what} while ${status}`).toBe(409);
        expect((await res.json()).error, what).toBe(MESSAGE);
      }
    }
    expect(await assignmentRows(scheduleId), "nothing changed").toEqual(before);
    expect(
      db.select().from(s.schedule).where(eq(s.schedule.id, scheduleId)).get()
        ?.status,
    ).toBe("draft");

    // The schedule's own page data says so, and a rename is still allowed.
    const getRoute = await scheduleRoute.GET(req("GET"), idParams(scheduleId));
    expect((await getRoute.json()).generationInProgress).toBe(true);
    const rename = await scheduleRoute.PUT(
      req("PUT", { name: "Renamed" }),
      idParams(scheduleId),
    );
    expect(rename.status).toBe(200);

    // Completed or failed: no longer refused (each call answers something else).
    db.update(s.generationJob)
      .set({ status: "completed" })
      .where(eq(s.generationJob.id, pending))
      .run();
    const done = await scheduleRoute.GET(req("GET"), idParams(scheduleId));
    expect((await done.json()).generationInProgress).toBe(false);
    const [addCall, removeCall, ...rest] = calls;
    expect((await addCall[1]()).status, "add after completed").toBe(201);

    db.update(s.generationJob)
      .set({ status: "failed" })
      .where(eq(s.generationJob.id, pending))
      .run();
    expect((await removeCall[1]()).status, "remove after failed").toBe(200);
    for (const [what, call] of rest) {
      const res = await call();
      expect(res.status, `${what} after the job finished`).not.toBe(409);
    }
  });
});

describe("a failed group run cannot leave schedules locked", () => {
  async function everyJobRow() {
    const { db } = await import("@/db");
    const { generationJob } = await import("@/db/schema");
    return db.select().from(generationJob).all();
  }

  it("a job row that cannot be created for the second member leaves no pending row and no mark; the first schedule is free at once", async () => {
    const { medSurgId } = await sampleWithDrafts();
    const group = await import("@/lib/engine/scheduler/group");
    const status = await import("@/lib/schedules/generation-status");
    const members = group.groupForSchedule(medSurgId);
    group.__setGroupTestHooks({ failJobInsertFor: [members[1].scheduleId] });

    const route = await import("@/app/api/scenarios/generate/route");
    const res = await route.POST(
      new Request("http://localhost/api/scenarios/generate", {
        method: "POST",
        body: JSON.stringify({ scheduleId: medSurgId, allUnits: true }),
      }),
    );
    expect(res.status).toBe(500);
    expect(await everyJobRow(), "the first row was rolled back").toEqual([]);
    expect(status.queuedJobIds()).toEqual([]);
    for (const m of members)
      expect(status.generationInProgress(m.scheduleId)).toBe(false);

    // The first member's schedule can be edited and generated again at once.
    group.__setGroupTestHooks({});
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const first = members[0];
    const shiftRow = db
      .select()
      .from(s.shift)
      .where(eq(s.shift.scheduleId, first.scheduleId))
      .all()[0];
    const nurse = db
      .select()
      .from(s.staff)
      .where(eq(s.staff.homeUnit, first.unit))
      .all()[0];
    const assignments =
      await import("@/app/api/schedules/[id]/assignments/route");
    const edit = await assignments.POST(
      new Request("http://localhost/x", {
        method: "POST",
        body: JSON.stringify({ shiftId: shiftRow.id, staffId: nurse.id }),
      }),
      { params: Promise.resolve({ id: first.scheduleId }) },
    );
    expect(edit.status).toBe(201);
    const again = await route.POST(
      new Request("http://localhost/api/scenarios/generate", {
        method: "POST",
        body: JSON.stringify({ scheduleId: first.scheduleId }),
      }),
    );
    expect(again.status).toBe(200);
    const { jobId } = await again.json();
    await waitFor(async () => {
      const row = await jobRow(jobId);
      return row.status === "completed" || row.status === "failed"
        ? row
        : undefined;
    }, "the single job");
    expect((await jobRow(jobId)).status).toBe("completed");
  });

  it("a bookkeeping throw for member 1 still lets member 2 run, and ends with no mark and no pending row", async () => {
    const { medSurgId } = await sampleWithDrafts();
    const group = await import("@/lib/engine/scheduler/group");
    const status = await import("@/lib/schedules/generation-status");
    const members = group.groupForSchedule(medSurgId);
    const jobs = group.createGroupJobs(members.map((m) => m.scheduleId));
    expect(status.queuedJobIds().sort()).toEqual(
      jobs.map((j) => j.jobId).sort(),
    );
    for (const m of members)
      expect(status.generationInProgress(m.scheduleId)).toBe(true);

    group.__setGroupTestHooks({ failBookkeepingFor: [members[0].scheduleId] });
    const outcomes = await group.runGenerationGroup(jobs, { seed: 1 });

    expect(outcomes).toHaveLength(2);
    expect(outcomes[1].status).toBe("completed");
    expect(await scenarioNames(members[1].scheduleId)).toHaveLength(2);
    expect(status.queuedJobIds()).toEqual([]);
    expect((await everyJobRow()).filter((j) => j.status === "pending")).toEqual(
      [],
    );
    for (const m of members)
      expect(status.generationInProgress(m.scheduleId)).toBe(false);
  });

  it("abandoning a run marks every still-pending member failed and clears its mark; a finished one keeps its result", async () => {
    const { medSurgId } = await sampleWithDrafts();
    const group = await import("@/lib/engine/scheduler/group");
    const status = await import("@/lib/schedules/generation-status");
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const members = group.groupForSchedule(medSurgId);
    const jobs = group.createGroupJobs(members.map((m) => m.scheduleId));
    db.update(s.generationJob)
      .set({ status: "completed" })
      .where(eq(s.generationJob.id, jobs[0].jobId))
      .run();
    group.abandonGroupJobs(jobs);
    expect((await jobRow(jobs[0].jobId)).status).toBe("completed");
    const left = await jobRow(jobs[1].jobId);
    expect(left.status).toBe("failed");
    expect(left.error).toBe(
      "Not generated: the run for all units stopped before this unit's turn.",
    );
    expect(status.queuedJobIds()).toEqual([]);
  });
});

describe("a known job is never taken for a stuck one", () => {
  it("a marked running job 20 minutes old is not reclaimed and still pauses changes; an unmarked one is reclaimed", async () => {
    const { medSurgId } = await sampleWithDrafts();
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const status = await import("@/lib/schedules/generation-status");
    const jobId = await createJob(medSurgId);
    db.update(s.generationJob)
      .set({
        status: "running",
        startedAt: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
      })
      .where(eq(s.generationJob.id, jobId))
      .run();

    status.markJobQueued(jobId);
    expect(status.reclaimStuckAndFindActiveJob(medSurgId)?.id).toBe(jobId);
    expect(status.generationInProgress(medSurgId)).toBe(true);
    expect((await jobRow(jobId)).status).toBe("running");
    const blocked = status.generationBlock(medSurgId);
    expect(blocked?.status).toBe(409);

    status.unmarkJobQueued(jobId);
    expect(status.generationInProgress(medSurgId)).toBe(false);
    expect(status.reclaimStuckAndFindActiveJob(medSurgId)).toBeUndefined();
    expect((await jobRow(jobId)).status).toBe("failed");
  });

  it("a waiting job does not overwrite the text of a row that was already failed", async () => {
    const { medSurgId, icuId } = await sampleWithDrafts();
    const group = await import("@/lib/engine/scheduler/group");
    const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const holder = group.withGenerationLock(async () => {
      await gate;
    });
    // One job already reclaimed (failed), one still pending: both ask while the lock is held.
    const reclaimed = await createJob(medSurgId);
    db.update(s.generationJob)
      .set({
        status: "failed",
        error: "Reclaimed: generation did not complete",
      })
      .where(eq(s.generationJob.id, reclaimed))
      .run();
    const pending = await createJob(icuId);
    const a = runGenerationJob(reclaimed, medSurgId, { seed: 1 });
    const b = runGenerationJob(pending, icuId, { seed: 1 });
    const failedRow = await jobRow(reclaimed);
    expect(failedRow.currentPhase).not.toBe(group.WAITING_PHASE);
    expect(failedRow.error).toBe("Reclaimed: generation did not complete");
    expect((await jobRow(pending)).currentPhase).toBe(group.WAITING_PHASE);
    open();
    await Promise.all([holder, a, b]);
    expect((await jobRow(reclaimed)).error).toBe(
      "Reclaimed: generation did not complete",
    );
    expect((await jobRow(pending)).status).toBe("completed");
  });
});

describe("leave approval, call-outs and swaps wait for a generation", () => {
  const MESSAGE =
    "A schedule is being generated for this unit. Try again when it finishes.";

  async function generatedWithJob() {
    const importBody = await importWorkbook(buildSampleWorkbook(TODAY));
    expect(importBody.warnings).toEqual([]);
    const scheduleId = await createScheduleForUnit("Med-Surg", PERIOD);
    const group = await import("@/lib/engine/scheduler/group");
    const jobId = await createJob(scheduleId);
    await group.runGenerationGroup([{ scheduleId, jobId }], { seed: 1 });
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const pending = await createJob(scheduleId);
    db.update(s.generationJob)
      .set({ startedAt: new Date().toISOString() })
      .where(eq(s.generationJob.id, pending))
      .run();
    const finish = () =>
      db
        .update(s.generationJob)
        .set({ status: "completed" })
        .where(eq(s.generationJob.id, pending))
        .run();
    const rows = await assignmentRows(scheduleId);
    return { scheduleId, rows, db, s, eq, finish };
  }
  const req = (method: string, body?: unknown) =>
    new Request("http://localhost/x", {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

  it("logging a call-out", async () => {
    const { rows, db, s, eq, finish } = await generatedWithJob();
    const target = rows[0];
    const route = await import("@/app/api/callouts/route");
    const body = {
      assignmentId: target.id,
      staffId: target.staffId,
      shiftId: target.shiftId,
      reason: "sick",
    };
    const refused = await route.POST(req("POST", body));
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe(MESSAGE);
    expect(
      db.select().from(s.assignment).where(eq(s.assignment.id, target.id)).get()
        ?.status,
    ).toBe("assigned");
    finish();
    expect((await route.POST(req("POST", body))).status).toBe(201);
  });

  it("approving leave: refused when an assignment it would cancel is in a schedule being generated; a denial or an approval touching nothing there goes through", async () => {
    const { rows, db, s, eq, finish } = await generatedWithJob();
    const target = rows[0];
    const shiftDate = db
      .select({ date: s.shift.date })
      .from(s.shift)
      .where(eq(s.shift.id, target.shiftId))
      .get()!.date;
    const leave = (staffId: string, start: string, end: string) =>
      db
        .insert(s.staffLeave)
        .values({
          staffId,
          leaveType: "vacation",
          startDate: start,
          endDate: end,
        })
        .returning()
        .get();
    const route = await import("@/app/api/staff-leave/[id]/route");
    const touching = leave(target.staffId, shiftDate, shiftDate);

    const refused = await route.PUT(
      req("PUT", { status: "approved" }),
      idParams(touching.id),
    );
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe(MESSAGE);
    expect(
      db
        .select()
        .from(s.staffLeave)
        .where(eq(s.staffLeave.id, touching.id))
        .get()?.status,
    ).toBe("pending");
    expect(
      db.select().from(s.assignment).where(eq(s.assignment.id, target.id)).get()
        ?.status,
    ).toBe("assigned");

    // A denial is never refused.
    const denied = await route.PUT(
      req("PUT", { status: "denied", denialReason: "short staffed" }),
      idParams(touching.id),
    );
    expect(denied.status).toBe(200);

    // An approval whose dates hold none of her assignments in that schedule goes through.
    const elsewhere = leave(target.staffId, "2030-01-01", "2030-01-02");
    expect(
      (
        await route.PUT(
          req("PUT", { status: "approved" }),
          idParams(elsewhere.id),
        )
      ).status,
    ).toBe(200);

    // Once the job has finished the approval is allowed.
    finish();
    const again = leave(target.staffId, shiftDate, shiftDate);
    expect(
      (await route.PUT(req("PUT", { status: "approved" }), idParams(again.id)))
        .status,
    ).toBe(200);
  });

  it("approving a swap: refused when either assignment's schedule is being generated", async () => {
    const { scheduleId, rows, db, s, eq, finish } = await generatedWithJob();
    const mine = rows[0];
    const other = rows.find((r) => r.staffId !== mine.staffId)!;
    const route = await import("@/app/api/swap-requests/[id]/route");
    const directed = db
      .insert(s.shiftSwapRequest)
      .values({
        requestingAssignmentId: mine.id,
        requestingStaffId: mine.staffId,
        targetAssignmentId: other.id,
        targetStaffId: other.staffId,
      })
      .returning()
      .get();
    const open = db
      .insert(s.shiftSwapRequest)
      .values({
        requestingAssignmentId: mine.id,
        requestingStaffId: mine.staffId,
      })
      .returning()
      .get();
    for (const swap of [directed, open]) {
      const refused = await route.PUT(
        req("PUT", { status: "approved" }),
        idParams(swap.id),
      );
      expect(refused.status).toBe(409);
      expect((await refused.json()).error).toBe(MESSAGE);
      expect(
        db
          .select()
          .from(s.shiftSwapRequest)
          .where(eq(s.shiftSwapRequest.id, swap.id))
          .get()?.status,
      ).toBe("pending");
    }
    // A request whose assignments are in another schedule is not held up: move
    // the generation to a schedule none of them is in.
    void scheduleId;
    finish();
    const allowed = await route.PUT(
      req("PUT", { status: "approved" }),
      idParams(open.id),
    );
    expect(allowed.status).not.toBe(409);
  });
});

describe("the variants page shows an all-units run's outcome on arrival", () => {
  const done = { status: "completed" as const };
  const m = (
    id: string,
    job: { status: "pending" | "running" | "completed" | "failed" } | null,
    at = "2026-12-25 10:00:00",
  ) => ({
    scheduleId: id,
    job: job && { ...job, createdAt: at },
  });

  it("one unit's own run beside another's finished one is followed, never listed (1.38.2)", async () => {
    const { groupView } = await import("@/lib/scenarios/group-view");
    const members = [
      m("ms", done, "2026-12-25 09:50:00"),
      m("icu", { status: "running" }),
    ];
    for (const selectedScheduleId of ["icu", "ms"])
      expect(
        groupView({
          members,
          selectedScheduleId,
          shownIds: [],
          arrivedFromGroupStart: false,
        }),
      ).toEqual({ show: false, poll: true, shownIds: [] });
    // Arriving from "Generate all units": the list, still followed.
    expect(
      groupView({
        members,
        selectedScheduleId: "icu",
        shownIds: [],
        arrivedFromGroupStart: true,
      }),
    ).toEqual({ show: true, poll: true, shownIds: ["ms", "icu"] });
  });

  it("a run under way is shown and followed", async () => {
    const { groupView } = await import("@/lib/scenarios/group-view");
    expect(
      groupView({
        members: [m("a", done), m("b", { status: "running" })],
        selectedScheduleId: "a",
        shownIds: [],
        arrivedFromGroupStart: false,
      }),
    ).toEqual({ show: true, poll: true, shownIds: ["a", "b"] });
  });

  it("arriving with the group marker shows a run that has already finished, without polling", async () => {
    const { groupView } = await import("@/lib/scenarios/group-view");
    expect(
      groupView({
        members: [m("a", done), m("b", done)],
        selectedScheduleId: "a",
        shownIds: [],
        arrivedFromGroupStart: true,
      }),
    ).toEqual({ show: true, poll: false, shownIds: ["a", "b"] });
    // The same page without the marker shows nothing for old jobs.
    expect(
      groupView({
        members: [m("a", done), m("b", done)],
        selectedScheduleId: "a",
        shownIds: [],
        arrivedFromGroupStart: false,
      }).show,
    ).toBe(false);
  });

  it("the list stays while the schedule on screen is one of the run's, and goes when another is picked", async () => {
    const { groupView } = await import("@/lib/scenarios/group-view");
    const members = [m("a", done), m("b", done)];
    expect(
      groupView({
        members,
        selectedScheduleId: "b",
        shownIds: ["a", "b"],
        arrivedFromGroupStart: false,
      }),
    ).toEqual({ show: true, poll: false, shownIds: ["a", "b"] });
    expect(
      groupView({
        members: [m("c", done), m("d", done)],
        selectedScheduleId: "c",
        shownIds: ["a", "b"],
        arrivedFromGroupStart: false,
      }).show,
    ).toBe(false);
  });

  it("a hospital with one unit never shows it", async () => {
    const { groupView } = await import("@/lib/scenarios/group-view");
    expect(
      groupView({
        members: [m("a", done)],
        selectedScheduleId: "a",
        shownIds: ["a"],
        arrivedFromGroupStart: true,
      }).show,
    ).toBe(false);
  });
});

// ─── Final fix wave ───────────────────────────────────────────────────────────

const RESTART_TEXT =
  "Not finished: the server restarted during generation. Generate again.";

async function postGenerate(body: unknown) {
  const route = await import("@/app/api/scenarios/generate/route");
  return route.POST(
    new Request("http://localhost/api/scenarios/generate", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
}

async function getGroup(scheduleId: string) {
  const route = await import("@/app/api/scenarios/generate/group/route");
  const res = await route.GET(
    new Request(
      `http://localhost/api/scenarios/generate/group?scheduleId=${scheduleId}`,
    ),
  );
  return (await res.json()) as {
    members: {
      scheduleId: string;
      name: string;
      unit: string;
      assignmentCount: number;
      skipped: string | null;
      note: string | null;
      job: { jobId: string; status: string; error: string | null } | null;
    }[];
    leftAlone: { scheduleId: string; name: string; unit: string }[];
  };
}

/** A second draft for a unit's dates, named so the tests can tell it apart. */
async function secondDraft(unit: UnitName, name: string) {
  const id = await createScheduleForUnit(unit, PERIOD);
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  db.update(s.schedule).set({ name }).where(eq(s.schedule.id, id)).run();
  return id;
}

/** Puts one nurse on one shift of the schedule by hand. */
async function placeByHand(scheduleId: string, n = 0) {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const shiftRow = db
    .select()
    .from(s.shift)
    .where(eq(s.shift.scheduleId, scheduleId))
    .limit(1)
    .offset(n)
    .get()!;
  const person = db.select().from(s.staff).limit(1).get()!;
  return db
    .insert(s.assignment)
    .values({
      shiftId: shiftRow.id,
      staffId: person.id,
      scheduleId,
      status: "assigned",
    })
    .returning()
    .get();
}

describe("a restart during a generation does not disable Generate", () => {
  it("the group status and the job status report a job nobody is working on as failed, and a new generation starts", async () => {
    const { medSurgId } = await sampleWithDrafts();
    vi.useRealTimers();
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const stuck = await createJob(medSurgId);
    db.update(s.generationJob)
      .set({
        status: "running",
        progress: 40,
        currentPhase: "Building Fairness schedule",
        startedAt: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
      })
      .where(eq(s.generationJob.id, stuck))
      .run();

    const before = await getGroup(medSurgId);
    const member = before.members.find((m) => m.unit === "Med-Surg")!;
    expect(member.job).toMatchObject({
      jobId: stuck,
      status: "failed",
      error: RESTART_TEXT,
    });
    const statusRoute =
      await import("@/app/api/scenarios/generate/status/route");
    const single = await (
      await statusRoute.GET(
        new Request(
          `http://localhost/api/scenarios/generate/status?jobId=${stuck}`,
        ),
      )
    ).json();
    expect(single).toMatchObject({ status: "failed", error: RESTART_TEXT });

    // A job this process knows is not reported failed, however old it is.
    const status = await import("@/lib/schedules/generation-status");
    status.markJobQueued(stuck);
    expect((await getGroup(medSurgId)).members[0].job?.status).toBe("running");
    status.unmarkJobQueued(stuck);

    // Generate again starts a new job.
    const res = await postGenerate({ scheduleId: medSurgId });
    expect(res.status).toBe(200);
    const { jobId } = await res.json();
    expect(jobId).not.toBe(stuck);
    await waitFor(async () => {
      const row = await jobRow(jobId);
      return row.status === "completed" || row.status === "failed"
        ? row
        : undefined;
    }, "the new job");
    expect((await jobRow(jobId)).status).toBe("completed");
  });
});

describe("one member per unit", () => {
  it("one unit with two drafts of the same dates is a group of one; the other draft is left alone, with its hand-placed assignment untouched after a run", async () => {
    await importWorkbook(buildSampleWorkbook(TODAY));
    const first = await createScheduleForUnit("Med-Surg", PERIOD);
    const second = await secondDraft("Med-Surg", "v2");
    const placed = await placeByHand(second);
    const group = await import("@/lib/engine/scheduler/group");

    const detail = group.groupDetailForSchedule(first);
    expect(detail.members.map((m) => m.scheduleId)).toEqual([first]);
    expect(detail.leftAlone.map((m) => [m.scheduleId, m.name])).toEqual([
      [second, "v2"],
    ]);
    const body = await getGroup(first);
    expect(body.members).toHaveLength(1);
    expect(body.leftAlone).toEqual([
      { scheduleId: second, name: "v2", unit: "Med-Surg" },
    ]);

    const jobs = [{ scheduleId: first, jobId: await createJob(first) }];
    const outcomes = await group.runGenerationGroup(jobs, { seed: 1 });
    expect(outcomes.map((o) => o.status)).toEqual(["completed"]);
    const after = await assignmentRows(second);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(placed.id);
    expect(await scenarioNames(second)).toEqual([]);
  });

  it("two units where one has two drafts: the schedule started from is its unit's member, the newest draft is the other unit's, the rest are left alone", async () => {
    const { medSurgId: older, icuId } = await sampleWithDrafts();
    const newer = await secondDraft("Med-Surg", "newer Med-Surg draft");
    const group = await import("@/lib/engine/scheduler/group");

    const fromIcu = group.groupDetailForSchedule(icuId);
    expect(fromIcu.members.map((m) => m.scheduleId).sort()).toEqual(
      [newer, icuId].sort(),
    );
    expect(fromIcu.leftAlone.map((m) => m.scheduleId)).toEqual([older]);

    const fromOlder = group.groupDetailForSchedule(older);
    expect(fromOlder.members.map((m) => m.scheduleId).sort()).toEqual(
      [older, icuId].sort(),
    );
    expect(fromOlder.leftAlone.map((m) => m.scheduleId)).toEqual([newer]);

    const body = await getGroup(icuId);
    expect(body.members).toHaveLength(2);
    expect(body.members.map((m) => m.name)).toContain("newer Med-Surg draft");
  });
});

describe("what a run for all units refuses up front", () => {
  it("a schedule that is not a draft gets 409 with one text, from either route path, and no job row", async () => {
    const { medSurgId, icuId } = await sampleWithDrafts();
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    db.update(s.schedule)
      .set({ status: "published" })
      .where(eq(s.schedule.id, medSurgId))
      .run();
    db.update(s.schedule)
      .set({ status: "archived" })
      .where(eq(s.schedule.id, icuId))
      .run();
    // Published: with the hint to unpublish; archived: without.
    for (const [body, text] of [
      [
        { scheduleId: medSurgId },
        "Only a draft schedule can be generated. Unpublish it first.",
      ],
      [{ scheduleId: icuId }, "Only a draft schedule can be generated."],
      [
        { scheduleId: medSurgId, allUnits: true },
        "Only a draft schedule can be generated. Unpublish it first.",
      ],
      [
        { scheduleId: icuId, allUnits: true },
        "Only a draft schedule can be generated.",
      ],
    ] as const) {
      const res = await postGenerate(body);
      expect(res.status, JSON.stringify(body)).toBe(409);
      expect((await res.json()).error, JSON.stringify(body)).toBe(text);
    }
    expect(db.select().from(s.generationJob).all()).toHaveLength(0);
  });
});

describe("the group status for the page", () => {
  it("each member has its name and how many assignments it holds", async () => {
    const { medSurgId, icuId } = await sampleWithDrafts();
    await placeByHand(icuId, 0);
    await placeByHand(icuId, 1);
    const body = await getGroup(medSurgId);
    const byUnit = Object.fromEntries(body.members.map((m) => [m.unit, m]));
    expect(byUnit["ICU"]).toMatchObject({
      scheduleId: icuId,
      name: "Six-week test, ICU",
      assignmentCount: 2,
    });
    expect(byUnit["Med-Surg"]).toMatchObject({
      scheduleId: medSurgId,
      assignmentCount: 0,
    });
  });

  it("the made-earlier note is on a unit whose latest job completed, except the one that completed last; none on a unit never generated or whose latest job failed", async () => {
    const { medSurgId, icuId } = await sampleWithDrafts();
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const job = (
      scheduleId: string,
      status: "completed" | "failed",
      completedAt: string,
    ) =>
      db
        .insert(s.generationJob)
        .values({
          scheduleId,
          status,
          progress: 100,
          currentPhase: "x",
          error: status === "failed" ? "boom" : null,
          completedAt,
        })
        .run();
    const noteOf = (body: Awaited<ReturnType<typeof getGroup>>, u: string) =>
      body.members.find((m) => m.unit === u)!.note;
    const { EARLIER_UNIT_NOTE } = await import("@/lib/engine/scheduler/group");

    // Never generated: no note anywhere.
    expect((await getGroup(medSurgId)).members.map((m) => m.note)).toEqual([
      null,
      null,
    ]);

    // ICU completed first, Med-Surg last: only ICU carries the note.
    job(icuId, "completed", "2026-11-16T10:00:00.000Z");
    job(medSurgId, "completed", "2026-11-16T10:05:00.000Z");
    let body = await getGroup(medSurgId);
    expect(noteOf(body, "ICU")).toBe(EARLIER_UNIT_NOTE);
    expect(noteOf(body, "Med-Surg")).toBeNull();

    // The other way round: the note moves.
    job(icuId, "completed", "2026-11-16T10:10:00.000Z");
    body = await getGroup(medSurgId);
    expect(noteOf(body, "ICU")).toBeNull();
    expect(noteOf(body, "Med-Surg")).toBe(EARLIER_UNIT_NOTE);

    // ICU's latest job failed: no note on it, and Med-Surg is the only
    // completed one, so none there either.
    job(icuId, "failed", "2026-11-16T10:15:00.000Z");
    body = await getGroup(medSurgId);
    expect(noteOf(body, "ICU")).toBeNull();
    expect(noteOf(body, "Med-Surg")).toBeNull();
  });
});

// ─── Follow-up round ──────────────────────────────────────────────────────────

describe("start-up closing leaves a live job alone", () => {
  it("a job this process has marked as queued survives closeUnfinishedJobs; an unmarked one is closed", async () => {
    const { medSurgId, icuId } = await sampleWithDrafts();
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const status = await import("@/lib/schedules/generation-status");
    const alive = await createJob(medSurgId);
    const dead = await createJob(icuId);
    for (const id of [alive, dead])
      db.update(s.generationJob)
        .set({ status: "running" })
        .where(eq(s.generationJob.id, id))
        .run();
    status.markJobQueued(alive);

    expect(status.closeUnfinishedJobs()).toBe(1);
    expect((await jobRow(alive)).status).toBe("running");
    expect((await jobRow(dead)).status).toBe("failed");
    expect((await jobRow(dead)).error).toBe(status.RESTARTED_JOB_TEXT);
    expect(status.generationInProgress(medSurgId)).toBe(true);

    // At a true boot nothing is marked: the same row is then closed.
    status.unmarkJobQueued(alive);
    expect(status.closeUnfinishedJobs()).toBe(1);
    expect((await jobRow(alive)).status).toBe("failed");
  });
});

describe("a finished job carries no old failure text", () => {
  it("a job whose row had an error text ends completed with error null", async () => {
    const { medSurgId } = await sampleWithDrafts();
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
    const jobId = await createJob(medSurgId);
    db.update(s.generationJob)
      .set({ error: "An old failure text" })
      .where(eq(s.generationJob.id, jobId))
      .run();
    await runGenerationJob(jobId, medSurgId, { seed: 1 });
    const row = await jobRow(jobId);
    expect(row.status).toBe("completed");
    expect(row.error).toBeNull();
  });
});

describe("the group status for a skipped unit with an older job", () => {
  it("reports the skip reason beside the older completed job, so the page can say Skipped", async () => {
    const { medSurgId, icuId } = await sampleWithDrafts();
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const { memberStatusLabel } = await import("@/lib/scenarios/group-view");
    db.insert(s.generationJob)
      .values({
        scheduleId: icuId,
        status: "completed",
        progress: 100,
        currentPhase: "Done",
        completedAt: "2026-11-16T10:00:00.000Z",
      })
      .run();
    db.update(s.staff)
      .set({ isActive: false })
      .where(eq(s.staff.homeUnit, "ICU"))
      .run();
    const icu = (await getGroup(medSurgId)).members.find(
      (m) => m.unit === "ICU",
    )!;
    expect(icu.job?.status).toBe("completed");
    expect(icu.skipped).toBe("ICU has no staff who can work there.");
    expect(
      memberStatusLabel({
        skipped: icu.skipped,
        job:
          icu.job &&
          ({ ...icu.job, currentPhase: null, progress: 100 } as never),
      }),
    ).toBe("Skipped");
  });
});
