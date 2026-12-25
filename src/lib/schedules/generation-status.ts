/**
 * Whether a schedule is being generated, and the jobs this process knows are
 * queued. A generation clears a schedule's assignments and rewrites them, so
 * while one is pending or running nothing else may change that schedule: a
 * manual edit would be lost when the job clears it and a publish would be undone.
 * The routes that change a schedule ask `generationBlock` first.
 */
import { db } from "@/db";
import { assignment, generationJob, shift } from "@/db/schema";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { NextResponse } from "next/server";
import { failureWords } from "@/lib/schedules/failure-words";
import { isWorkingStatus } from "@/lib/staffing/working-status";

export const GENERATION_IN_PROGRESS_MESSAGE =
  "A schedule is being generated for this unit. Try again when it finishes.";

/**
 * A generation takes well under a minute; a job pending or running for longer
 * means the process died mid-run (server restart, crash), and without
 * reclamation the schedule would be blocked for good.
 */
export const STALE_JOB_MS = 10 * 60 * 1000;

/**
 * Written on a job that was pending or running when the server stopped, and
 * said of a stuck job by the status routes: nobody is working on it any more.
 */
export const RESTARTED_JOB_TEXT =
  "Not finished: the server restarted during generation. Generate again.";

// Jobs this process knows are queued or running, from the moment the job row is
// created until the job ends (a group's later members, a job waiting for the
// generation lock, a long run). Such a job is never taken for a stuck one: a row
// is stuck only when this process does not know it (a crash or restart). On
// globalThis so it is one per process whichever route bundle loads this module.
const QUEUED_KEY = Symbol.for("cah-scheduler.queued-generation-jobs");

function queuedJobs(): Set<string> {
  const g = globalThis as unknown as Record<symbol, Set<string> | undefined>;
  return (g[QUEUED_KEY] ??= new Set<string>());
}

/** Added when a job is created or queued. */
export function markJobQueued(jobId: string): void {
  queuedJobs().add(jobId);
}

/** Removed when a job has ended (finished, failed or aborted) or its run was abandoned. */
export function unmarkJobQueued(jobId: string): void {
  queuedJobs().delete(jobId);
}

/** The jobs this process holds as queued or running (for tests and diagnostics). */
export function queuedJobIds(): string[] {
  return [...queuedJobs()];
}

/**
 * A time stored on a job row, in ms. `startedAt` is an ISO string; `createdAt`
 * is SQLite's datetime('now'), UTC without a zone mark, which `new Date()`
 * would read as local time (hours off the real age of the job, either way).
 */
export function jobTime(stored: string): number {
  return /[zZ]|[+-]\d\d:?\d\d$/.test(stored)
    ? new Date(stored).getTime()
    : new Date(stored.replace(" ", "T") + "Z").getTime();
}

type JobRow = typeof generationJob.$inferSelect;

/** A pending or running job that this process does not know: nobody is working on it any more. */
export function isStuckJob(job: JobRow): boolean {
  if (job.status !== "pending" && job.status !== "running") return false;
  if (queuedJobs().has(job.id)) return false;
  return Date.now() - jobTime(job.startedAt ?? job.createdAt) > STALE_JOB_MS;
}

/**
 * A job row as the status routes report it: a job `isStuckJob` calls stuck is
 * reported as failed (what the reclaim would write), so a page never waits on
 * a job nobody is working on. Any other row is returned as it is.
 */
export function reportedJob<T extends JobRow>(job: T): T {
  if (!isStuckJob(job)) return job;
  const text = failureWords(job.id, RESTARTED_JOB_TEXT);
  return { ...job, status: "failed", error: text, currentPhase: text };
}

/**
 * Start-up: marks every pending or running job row failed. The queue and the
 * generation lock live in the process, so at a true boot no job can be alive
 * and the set of queued marks is empty; a row left over from before a restart
 * would otherwise keep Generate disabled for good. A job this process has
 * marked as queued is alive (the dev server may run `register()` again in the
 * same process) and is never touched. Returns how many rows it closed.
 */
export function closeUnfinishedJobs(): number {
  const alive = queuedJobIds();
  const unfinished = db
    .select({ id: generationJob.id })
    .from(generationJob)
    .where(inArray(generationJob.status, ["pending", "running"]))
    .all()
    .filter((j) => !alive.includes(j.id));
  for (const { id } of unfinished) closeRestarted(id);
  return unfinished.length;
}

/** Marks a job nobody is working on any more as failed. */
function closeRestarted(jobId: string): void {
  const text = failureWords(jobId, RESTARTED_JOB_TEXT);
  db.update(generationJob)
    .set({
      status: "failed",
      error: text,
      currentPhase: text,
      completedAt: new Date().toISOString(),
    })
    .where(eq(generationJob.id, jobId))
    .run();
}

function activeJobs(scheduleId: string): JobRow[] {
  return db
    .select()
    .from(generationJob)
    .where(eq(generationJob.scheduleId, scheduleId))
    .all()
    .filter((j) => j.status === "pending" || j.status === "running");
}

/**
 * The job already running for a schedule, if any, after marking stuck ones
 * failed (see STALE_JOB_MS). A job this process knows is queued is never
 * reclaimed.
 */
export function reclaimStuckAndFindActiveJob(
  scheduleId: string,
): JobRow | undefined {
  let existing: JobRow | undefined;
  for (const job of activeJobs(scheduleId)) {
    if (isStuckJob(job)) {
      closeRestarted(job.id);
    } else {
      existing = job;
    }
  }
  return existing;
}

/** True while a job for the schedule is pending or running (stuck ones ignored). */
export function generationInProgress(scheduleId: string): boolean {
  return activeJobs(scheduleId).some((j) => !isStuckJob(j));
}

/**
 * `generationBlock` for several schedules: the 409 answer when any of them is
 * being generated, else null.
 */
export function generationBlockAny(
  scheduleIds: (string | null | undefined)[],
): NextResponse | null {
  for (const id of new Set(scheduleIds)) {
    const blocked = generationBlock(id);
    if (blocked) return blocked;
  }
  return null;
}

/**
 * The 409 answer for a route that would change a schedule being generated, or
 * null when it may go ahead.
 */
export function generationBlock(
  scheduleId: string | null | undefined,
): NextResponse | null {
  if (!scheduleId || !generationInProgress(scheduleId)) return null;
  return NextResponse.json(
    { error: GENERATION_IN_PROGRESS_MESSAGE },
    { status: 409 },
  );
}

/**
 * Approving leave cancels the nurse's assignments in the leave period (and
 * posts coverage for them): the 409 answer when any schedule that holds one of
 * those assignments is being generated, else null.
 */
export function generationBlockForLeave(
  staffId: string,
  startDate: string,
  endDate: string,
): NextResponse | null {
  const affected = db
    .select({ scheduleId: assignment.scheduleId, status: assignment.status })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .where(
      and(
        eq(assignment.staffId, staffId),
        gte(shift.date, startDate),
        lte(shift.date, endDate),
      ),
    )
    .all()
    .filter((a) => isWorkingStatus(a.status));
  return generationBlockAny(affected.map((a) => a.scheduleId));
}

/**
 * Approving a swap changes the schedule(s) of the assignment(s) involved: the
 * 409 answer when any of them is being generated, else null.
 */
export function generationBlockForSwap(
  assignmentIds: (string | null | undefined)[],
): NextResponse | null {
  const ids = assignmentIds.filter((id): id is string => !!id);
  if (ids.length === 0) return null;
  const rows = db
    .select({ scheduleId: assignment.scheduleId })
    .from(assignment)
    .where(inArray(assignment.id, ids))
    .all();
  return generationBlockAny(rows.map((r) => r.scheduleId));
}
