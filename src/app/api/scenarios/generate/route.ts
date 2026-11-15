import { db } from "@/db";
import { generationJob, schedule } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { runGenerationJob } from "@/lib/engine/scheduler/runner";
import {
  abandonGroupJobs,
  createGroupJobs,
  groupDetailForSchedule,
  runGenerationGroup,
} from "@/lib/engine/scheduler/group";
import {
  markJobQueued,
  reclaimStuckAndFindActiveJob,
} from "@/lib/schedules/generation-status";
import {
  preflightProblem,
  skippedText,
} from "@/lib/schedules/generation-preflight";

type ScheduleRow = typeof schedule.$inferSelect;

const NOT_A_DRAFT_MESSAGE = "Only a draft schedule can be generated.";
const PUBLISHED_MESSAGE = `${NOT_A_DRAFT_MESSAGE} Unpublish it first.`;

/**
 * Creates the job row and records that this process has it queued, so the
 * stuck-job reclaim leaves it alone however long it waits for its turn.
 */
function createJob(scheduleId: string, phase = "Queued") {
  const job = db
    .insert(generationJob)
    .values({
      scheduleId,
      status: "pending",
      progress: 0,
      currentPhase: phase,
    })
    .returning()
    .get();
  markJobQueued(job.id);
  return job;
}

/**
 * "Generate all units for these dates": one job for each unit's draft schedule
 * with exactly the same dates as `scheduleRecord` (one draft per unit: the
 * schedule it was started from for its own unit, the newest for the others;
 * a unit's other drafts are reported as leftAlone and not generated), started
 * one after the other, tightest unit first. A member that already has a job
 * running is skipped and reported as alreadyRunning. A member with no staff or
 * no shifts gets no job and is reported with `skipped` and the reason; the
 * others run. Nothing is started, and the answer is 422, only when no member
 * can be generated.
 */
function generateAllUnits(scheduleRecord: ScheduleRow) {
  const { members, leftAlone } = groupDetailForSchedule(scheduleRecord.id);
  if (members.length === 0) {
    return NextResponse.json({ error: NOT_A_DRAFT_MESSAGE }, { status: 409 });
  }

  const planned = members.map((m) => {
    const running = reclaimStuckAndFindActiveJob(m.scheduleId) !== undefined;
    let skipped: string | null = null;
    if (!running) {
      const record = db
        .select()
        .from(schedule)
        .where(eq(schedule.id, m.scheduleId))
        .get();
      const problem = record ? preflightProblem(record) : null;
      if (problem) skipped = skippedText(m.unit, problem);
    }
    return { ...m, running, skipped };
  });

  if (planned.every((m) => m.skipped !== null)) {
    return NextResponse.json(
      { error: planned.map((m) => m.skipped).join(" ") },
      { status: 422 },
    );
  }

  // All the group's job rows are created in one transaction, and marked queued
  // only once it has committed: a failure here leaves nothing pending behind.
  const toCreate = planned
    .filter((m) => !m.running && m.skipped === null)
    .map((m) => m.scheduleId);
  let toRun: { scheduleId: string; jobId: string }[];
  try {
    toRun = createGroupJobs(toCreate);
  } catch (err) {
    console.error("[generate] could not create the jobs", err);
    return NextResponse.json(
      { error: "Could not start generation. Try again." },
      { status: 500 },
    );
  }
  const jobIdOf = new Map(toRun.map((m) => [m.scheduleId, m.jobId]));
  const group = planned.map((m) => ({
    scheduleId: m.scheduleId,
    name: m.name,
    unit: m.unit,
    jobId: jobIdOf.get(m.scheduleId) ?? null,
    alreadyRunning: m.running,
    skipped: m.skipped,
  }));

  if (toRun.length > 0) {
    try {
      setImmediate(() => {
        // runGenerationGroup cleans up after itself; this is for the case that
        // it could not even start.
        runGenerationGroup(toRun).catch((err) => {
          console.error(err);
          abandonGroupJobs(toRun);
        });
      });
    } catch (err) {
      console.error("[generate] could not start the run", err);
      abandonGroupJobs(toRun);
      return NextResponse.json(
        { error: "Could not start generation. Try again." },
        { status: 500 },
      );
    }
  }
  return NextResponse.json({ group, leftAlone });
}

export async function POST(request: Request) {
  const body = await request.json();
  const { scheduleId } = body;

  if (!scheduleId) {
    return NextResponse.json({ error: "scheduleId required" }, { status: 400 });
  }

  // Verify the schedule exists
  const scheduleRecord = db
    .select()
    .from(schedule)
    .where(eq(schedule.id, scheduleId))
    .get();
  if (!scheduleRecord) {
    return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
  }

  // Regeneration deletes every assignment on the schedule (including manual
  // fills and callout replacements). Staff are relying on a published
  // schedule, so only a draft is generated: refuse before any job row exists
  // (the job re-checks this when it gets its turn).
  if (scheduleRecord.status !== "draft") {
    return NextResponse.json(
      {
        error:
          scheduleRecord.status === "published"
            ? PUBLISHED_MESSAGE
            : NOT_A_DRAFT_MESSAGE,
      },
      { status: 409 },
    );
  }

  if (body.allUnits === true) return generateAllUnits(scheduleRecord);

  const problem = preflightProblem(scheduleRecord);
  if (problem) {
    return NextResponse.json(
      { error: problem.error },
      { status: problem.status },
    );
  }

  // Reject if a job is already running for this schedule.
  const existingJob = reclaimStuckAndFindActiveJob(scheduleId);
  if (existingJob) {
    return NextResponse.json(
      { error: "Generation already in progress", jobId: existingJob.id },
      { status: 409 },
    );
  }

  // Create the job record
  const job = createJob(scheduleId);

  // Start generation in background after this response is sent
  try {
    setImmediate(() => {
      runGenerationJob(job.id, scheduleId).catch(console.error);
    });
  } catch (err) {
    console.error("[generate] could not start the run", err);
    abandonGroupJobs([{ jobId: job.id }]);
    return NextResponse.json(
      { error: "Could not start generation. Try again." },
      { status: 500 },
    );
  }

  return NextResponse.json({ jobId: job.id });
}
