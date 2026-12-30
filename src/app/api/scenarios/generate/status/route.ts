import { db } from "@/db";
import { generationJob } from "@/db/schema";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { GENERATION_FAILED, plainStoredError } from "@/lib/plain-error";
import {
  isStuckJob,
  jobTime,
  reportedJob,
} from "@/lib/schedules/generation-status";

/**
 * The run under way, for a page opened without a schedule: the job at work, or
 * else the one next in line (a run for all units makes its jobs in turn order).
 */
function runUnderWay() {
  const jobs = db
    .select()
    .from(generationJob)
    .where(inArray(generationJob.status, ["pending", "running"]))
    .orderBy(asc(generationJob.createdAt), asc(sql`rowid`))
    .all()
    .filter((j) => !isStuckJob(j));
  const job = jobs.find((j) => j.status === "running") ?? jobs[0];
  return job ? { jobId: job.id, scheduleId: job.scheduleId } : null;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  if (searchParams.get("active") === "1")
    return NextResponse.json({ run: runUnderWay() });
  const jobId = searchParams.get("jobId");

  if (!jobId) {
    return NextResponse.json(
      { error: "jobId query parameter required" },
      { status: 400 },
    );
  }

  const found = db
    .select()
    .from(generationJob)
    .where(eq(generationJob.id, jobId))
    .get();

  if (!found) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }
  // A job nobody is working on any more is reported as failed, so a page
  // polling it stops waiting.
  const job = reportedJob(found);

  return NextResponse.json({
    jobId: job.id,
    status: job.status,
    progress: job.progress,
    currentPhase: job.currentPhase,
    error: plainStoredError(job.error, GENERATION_FAILED),
    warnings: job.warnings,
    startedAt: job.startedAt,
    // By the server's own clock, for the time a page shows beside the bar.
    runningSeconds: job.startedAt
      ? Math.max(0, Math.round((Date.now() - jobTime(job.startedAt)) / 1000))
      : null,
    completedAt: job.completedAt,
  });
}
