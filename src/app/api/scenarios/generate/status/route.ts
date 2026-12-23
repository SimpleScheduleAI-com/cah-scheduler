import { db } from "@/db";
import { generationJob } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { GENERATION_FAILED, plainStoredError } from "@/lib/plain-error";
import { reportedJob } from "@/lib/schedules/generation-status";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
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
    completedAt: job.completedAt,
  });
}
