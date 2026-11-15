/**
 * Whether a schedule is being generated, and the jobs this process knows are
 * queued. A generation clears a schedule's assignments and rewrites them, so
 * while one is pending or running nothing else may change that schedule: a
 * manual edit would be lost when the job clears it and a publish would be undone.
 * The routes that change a schedule ask `generationBlock` first.
 */
import { db } from "@/db";
import { generationJob } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

export const GENERATION_IN_PROGRESS_MESSAGE =
  "A schedule is being generated for this unit. Try again when it finishes.";

/**
 * A generation takes well under a minute; a job pending or running for longer
 * means the process died mid-run (server restart, crash), and without
 * reclamation the schedule would be blocked for good.
 */
export const STALE_JOB_MS = 10 * 60 * 1000;

// Jobs this process has queued and not yet started (a group's later members, a
// job waiting for the generation lock). Such a job may wait a long time behind
// others, so it is never taken for a stuck one. On globalThis so it is one per
// process whichever route bundle loads this module.
const QUEUED_KEY = Symbol.for("cah-scheduler.queued-generation-jobs");

function queuedJobs(): Set<string> {
  const g = globalThis as unknown as Record<symbol, Set<string> | undefined>;
  return (g[QUEUED_KEY] ??= new Set<string>());
}

/** Added when a job is created or queued. */
export function markJobQueued(jobId: string): void {
  queuedJobs().add(jobId);
}

/** Removed when a job starts or aborts. */
export function unmarkJobQueued(jobId: string): void {
  queuedJobs().delete(jobId);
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

/** A pending or running job that no process is working on any more. */
export function isStuckJob(job: JobRow): boolean {
  if (job.status !== "pending" && job.status !== "running") return false;
  if (queuedJobs().has(job.id)) return false;
  return Date.now() - jobTime(job.startedAt ?? job.createdAt) > STALE_JOB_MS;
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
      db.update(generationJob)
        .set({
          status: "failed",
          error: "Reclaimed: generation did not complete (process restarted?)",
          completedAt: new Date().toISOString(),
        })
        .where(eq(generationJob.id, job.id))
        .run();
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
