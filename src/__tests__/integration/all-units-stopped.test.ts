/**
 * "Generate all units" that stops part-way: a later unit's save fails, or the
 * server stops between two units (1.40.1). In 1.40.0 the first unit was then
 * built as if the second one's old draft were gone, although it stayed: the
 * nurses they share were booked twice (founder's demo hospital, 7 of 8 cases).
 *
 * Three ICU nurses are on leave, so the ICU borrows Med-Surg nurses. Checked in
 * both stops: no broken hard rule that was not there before the press, every
 * message true for its unit, and the figures of the unit that was saved counted
 * with the hours that are saved (generated again on its own, it comes out the
 * same, cards included).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  addIsoDays,
  createScheduleForUnit,
  importWorkbook,
  TODAY,
  useScratchDatabase,
} from "./sample-harness";
import { icuNursesOnLeave, seenSchedule as seen } from "./seen-schedule";

useScratchDatabase();
vi.setConfig({ testTimeout: 300_000 });
afterEach(() => vi.restoreAllMocks());

const PERIOD = { start: "2026-11-23", end: addIsoDays("2026-11-23", 27) };

const load = async () => ({
  db: (await import("@/db")).db,
  sqlite: (await import("@/db")).sqlite,
  s: await import("@/db/schema"),
  eq: (await import("drizzle-orm")).eq,
  group: await import("@/lib/engine/scheduler/group"),
  runner: await import("@/lib/engine/scheduler/runner"),
  status: await import("@/lib/schedules/generation-status"),
  engine: await import("@/lib/engine/rule-engine"),
});

/** Both units drafted; the ICU already generated once and using Med-Surg nurses. */
async function icuDrafted(shortStaffed: boolean) {
  await importWorkbook(buildSampleWorkbook(TODAY, { shortStaffed }));
  const medSurg = await createScheduleForUnit("Med-Surg", PERIOD);
  const icu = await createScheduleForUnit("ICU", PERIOD);
  const { db, s, eq, group, runner } = await load();
  await icuNursesOnLeave(PERIOD);
  const [job] = group.createGroupJobs([icu]);
  await runner.runGenerationJob(job.jobId, icu);
  const borrowed = db
    .select({ home: s.staff.homeUnit })
    .from(s.assignment)
    .innerJoin(s.staff, eq(s.assignment.staffId, s.staff.id))
    .where(eq(s.assignment.scheduleId, icu))
    .all()
    .filter((r) => r.home !== "ICU");
  expect(borrowed.length).toBeGreaterThan(0);
  expect(await broken(medSurg, icu)).toEqual([]);
  return { medSurg, icu };
}

const broken = async (...ids: string[]) => {
  const { engine } = await load();
  return ids.flatMap((id) =>
    engine
      .evaluateSchedule(id)
      .hardViolations // An empty schedule is short of everybody: no clash.
      .filter((v) => !["min-staff", "charge-nurse"].includes(v.ruleId))
      .map((v) => `${v.ruleId}: ${v.description}`),
  );
};

/** What the all-units list of the page says of each unit. */
async function listed(from: string) {
  const { GET } = await import("@/app/api/scenarios/generate/group/route");
  const { members } = await (
    await GET(new Request(`http://localhost/x?scheduleId=${from}`))
  ).json();
  return Object.fromEntries(
    members.map(
      (m: {
        unit: string;
        assignmentCount: number;
        job: { status: string; error: string | null };
      }) => [m.unit, { ...m.job, people: m.assignmentCount }],
    ),
  );
}

/** Generated again on its own, from what is saved, `id` comes out as it is. */
async function expectCountedWithWhatIsSaved(id: string) {
  const { group, runner } = await load();
  const saved = await seen(id);
  expect(saved.schedule.length).toBeGreaterThan(0);
  const [job] = group.createGroupJobs([id]);
  await runner.runGenerationJob(job.jobId, id);
  expect(await seen(id)).toEqual(saved);
}

const CLEARED =
  "Its earlier draft was cleared when this run started. Generate it again.";

describe.each([
  ["full sample", false],
  ["short-staffed sample", true],
])("an all-units run that stops part-way, %s", (_, shortStaffed) => {
  it("the second unit cannot be saved", async () => {
    const { medSurg, icu } = await icuDrafted(shortStaffed);
    const { sqlite, group } = await load();
    vi.spyOn(console, "error").mockImplementation(() => {});
    sqlite.exec(
      `CREATE TRIGGER inject BEFORE INSERT ON scenario WHEN NEW.schedule_id = '${icu}' BEGIN SELECT RAISE(ABORT, 'injected'); END`,
    );
    const order = group.groupForSchedule(medSurg).map((m) => m.scheduleId);
    expect(order).toEqual([medSurg, icu]);
    await group.runGenerationGroup(group.createGroupJobs(order));

    expect(await broken(medSurg, icu)).toEqual([]);
    const units = await listed(medSurg);
    expect(units["Med-Surg"].status).toBe("completed");
    expect(units.ICU).toMatchObject({
      status: "failed",
      error: `The schedule could not be saved. ${CLEARED}`,
      people: 0,
    });
    await expectCountedWithWhatIsSaved(medSurg);

    // On its own: nothing to clear, so nothing was changed.
    const { runner } = await load();
    const [alone] = group.createGroupJobs([icu]);
    await runner.runGenerationJob(alone.jobId, icu);
    expect((await listed(medSurg)).ICU.error).toBe(
      "The schedule could not be saved. Nothing was changed. Generate again.",
    );
  });

  it("the drafts cannot be cleared: nothing runs and nothing was changed", async () => {
    const { medSurg, icu } = await icuDrafted(shortStaffed);
    const { sqlite, group } = await load();
    const before = [await seen(medSurg), await seen(icu)];
    sqlite.exec(
      `CREATE TRIGGER inject BEFORE DELETE ON scenario WHEN OLD.schedule_id = '${icu}' BEGIN SELECT RAISE(ABORT, 'injected'); END`,
    );
    const jobs = group.createGroupJobs([medSurg, icu]);
    await expect(group.runGenerationGroup(jobs)).rejects.toThrow("injected");
    expect([await seen(medSurg), await seen(icu)]).toEqual(before);
    const units = await listed(medSurg);
    for (const unit of ["Med-Surg", "ICU"])
      expect(units[unit]).toMatchObject({
        status: "failed",
        error: group.RUN_STOPPED_TEXT,
      });
  });

  it("the server stops between the two units", async () => {
    const { medSurg, icu } = await icuDrafted(shortStaffed);
    const { group, status } = await load();
    const jobs = group.createGroupJobs([medSurg, icu]);
    // The run never gets to the ICU: it is left where it stood.
    let reached!: () => void;
    const between = new Promise<void>((resolve) => (reached = resolve));
    group.__setGroupTestHooks({
      stopAfter: { scheduleId: medSurg, reached },
    });
    void group.runGenerationGroup(jobs);
    await between;
    group.__setGroupTestHooks({});
    // The next start of the server.
    for (const j of jobs) status.unmarkJobQueued(j.jobId);
    status.closeUnfinishedJobs();

    expect(await broken(medSurg, icu)).toEqual([]);
    const units = await listed(medSurg);
    expect(units["Med-Surg"].status).toBe("completed");
    expect(units.ICU).toMatchObject({
      status: "failed",
      error: `Not finished: the server restarted during generation. ${CLEARED}`,
      people: 0,
    });
    await expectCountedWithWhatIsSaved(medSurg);
  });
});
