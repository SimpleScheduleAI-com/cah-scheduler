/**
 * What Generate and "Generate all units" do with a nurse who called out (1.41.8):
 * the window before a run says the new schedule "does not know about the callout
 * and may put" the nurse there again. With nothing else changed the same schedule
 * comes out, so the nurse is back; approved leave keeps the nurse off.
 */
import { expect, it, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  addIsoDays,
  createScheduleForUnit,
  importWorkbook,
  TODAY,
  useScratchDatabase,
} from "./sample-harness";

useScratchDatabase();
vi.setConfig({ testTimeout: 300_000 });

it("a run reads no callout, and does read leave", async () => {
  await importWorkbook(buildSampleWorkbook(TODAY));
  const id = await createScheduleForUnit("Med-Surg", {
    start: "2026-11-23",
    end: addIsoDays("2026-11-23", 27),
  });
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const group = await import("@/lib/engine/scheduler/group");
  const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
  const { waitingRequestsOn } =
    await import("@/lib/schedules/waiting-requests");

  const generate = async () => {
    const [job] = group.createGroupJobs([id]);
    await runGenerationJob(job.jobId, id);
  };
  const generateAll = () =>
    group.runGenerationGroup(group.createGroupJobs([id]));
  const working = () =>
    db
      .select()
      .from(s.assignment)
      .where(eq(s.assignment.scheduleId, id))
      .all()
      .filter((a) => a.status === "assigned");
  const callOut = () => {
    const [a] = working().sort((x, y) => (x.id < y.id ? -1 : 1));
    db.update(s.assignment)
      .set({ status: "called_out" })
      .where(eq(s.assignment.id, a.id))
      .run();
    db.insert(s.callout)
      .values({
        assignmentId: a.id,
        staffId: a.staffId,
        shiftId: a.shiftId,
        reason: "sick",
      })
      .run();
    expect(waitingRequestsOn(id).callouts).toHaveLength(1);
    return a;
  };
  const isBack = (a: { staffId: string; shiftId: string }) =>
    working().some((w) => w.staffId === a.staffId && w.shiftId === a.shiftId);

  await generate();
  for (const run of [generate, generateAll]) {
    const a = callOut();
    expect(isBack(a)).toBe(false);
    await run();
    expect(isBack(a)).toBe(true);
    expect(waitingRequestsOn(id).callouts).toEqual([]);
  }

  const a = callOut();
  const { date } = db
    .select()
    .from(s.shift)
    .where(eq(s.shift.id, a.shiftId))
    .get()!;
  db.insert(s.staffLeave)
    .values({
      staffId: a.staffId,
      leaveType: "sick",
      startDate: date,
      endDate: date,
      status: "approved",
    })
    .run();
  expect(waitingRequestsOn(id).callouts[0].onLeave).toBe(true);
  await generate();
  expect(isBack(a)).toBe(false);
});
