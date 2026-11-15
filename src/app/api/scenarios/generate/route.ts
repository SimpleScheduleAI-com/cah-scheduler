import { db } from "@/db";
import { generationJob, schedule, shift, staff } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { runGenerationJob } from "@/lib/engine/scheduler/runner";
import {
  groupForSchedule,
  runGenerationGroup,
} from "@/lib/engine/scheduler/group";
import { matchUnitName } from "@/lib/units/names";

type ScheduleRow = typeof schedule.$inferSelect;

/**
 * Why a schedule cannot be generated yet (nobody to schedule, no shifts), as the
 * message to show, or null. Generation needs staff and shifts to work with: fail
 * here with a plain-language message instead of queueing a job that dies opaquely.
 */
function preflightProblem(scheduleRecord: ScheduleRow): {
  error: string;
  status: number;
} | null {
  // Staff-per-unit mirrors /api/units: active staff whose homeUnit matches.
  let activeUnitStaff = db
    .select({ id: staff.id })
    .from(staff)
    .where(
      and(eq(staff.isActive, true), eq(staff.homeUnit, scheduleRecord.unit)),
    )
    .all();
  if (activeUnitStaff.length === 0) {
    // The staff API stores a home unit as typed ("med-surg"); the generator
    // resolves it against the stored unit name (matchUnitName), so the
    // preflight does too before it says there is nobody.
    activeUnitStaff = db
      .select({ id: staff.id, homeUnit: staff.homeUnit })
      .from(staff)
      .where(eq(staff.isActive, true))
      .all()
      .filter(
        (s) =>
          !!s.homeUnit &&
          matchUnitName(s.homeUnit, [scheduleRecord.unit]) !== null,
      );
  }
  if (activeUnitStaff.length === 0) {
    return {
      error: `No active staff are assigned to ${scheduleRecord.unit}. Import your roster or add staff before generating.`,
      status: 422,
    };
  }

  const scheduleShifts = db
    .select({ id: shift.id })
    .from(shift)
    .where(eq(shift.scheduleId, scheduleRecord.id))
    .all();
  if (scheduleShifts.length === 0) {
    return {
      error:
        "This schedule period has no shifts yet. Check the schedule's date range and shift definitions.",
      status: 422,
    };
  }
  return null;
}

/**
 * A time stored on a job row, in ms. `startedAt` is an ISO string; `createdAt`
 * is SQLite's datetime('now'), UTC without a zone mark, which `new Date()`
 * would read as local time (hours off the real age of the job, either way).
 */
function timeOf(stored: string): number {
  return /[zZ]|[+-]\d\d:?\d\d$/.test(stored)
    ? new Date(stored).getTime()
    : new Date(stored.replace(" ", "T") + "Z").getTime();
}

/**
 * The job already running for a schedule, if any — but first reclaim jobs stuck
 * in pending/running for >10 minutes. A generation takes well under a minute; a
 * stuck job means the process died mid-run (server restart, crash), and without
 * reclamation the schedule is PERMANENTLY blocked from regenerating —
 * unrecoverable for a hospital without IT.
 */
function activeJobFor(scheduleId: string) {
  const STALE_JOB_MS = 10 * 60 * 1000;
  const activeJobs = db
    .select()
    .from(generationJob)
    .where(eq(generationJob.scheduleId, scheduleId))
    .all()
    .filter((j) => j.status === "pending" || j.status === "running");

  let existingJob: (typeof activeJobs)[number] | undefined;
  for (const job of activeJobs) {
    const startedMs = timeOf(job.startedAt ?? job.createdAt);
    if (Date.now() - startedMs > STALE_JOB_MS) {
      db.update(generationJob)
        .set({
          status: "failed",
          error: "Reclaimed: generation did not complete (process restarted?)",
          completedAt: new Date().toISOString(),
        })
        .where(eq(generationJob.id, job.id))
        .run();
    } else {
      existingJob = job;
    }
  }
  return existingJob;
}

function createJob(scheduleId: string) {
  return db
    .insert(generationJob)
    .values({
      scheduleId,
      status: "pending",
      progress: 0,
      currentPhase: "Queued",
    })
    .returning()
    .get();
}

/**
 * "Generate all units for these dates": one job for each draft schedule with
 * exactly the same dates as `scheduleRecord`, started one after the other,
 * tightest unit first. A member that already has a job running is skipped and
 * reported as alreadyRunning. If any member to be generated has no staff or no
 * shifts, nothing is started and the message names its unit.
 */
function generateAllUnits(scheduleRecord: ScheduleRow) {
  const members = groupForSchedule(scheduleRecord.id);
  if (members.length === 0) {
    return NextResponse.json(
      { error: "Only a draft schedule can be generated for all units." },
      { status: 409 },
    );
  }

  const planned = members.map((m) => ({
    ...m,
    running: activeJobFor(m.scheduleId) !== undefined,
  }));

  for (const m of planned) {
    if (m.running) continue;
    const record = db
      .select()
      .from(schedule)
      .where(eq(schedule.id, m.scheduleId))
      .get();
    const problem = record ? preflightProblem(record) : null;
    if (problem) {
      return NextResponse.json(
        { error: `${m.unit}: ${problem.error}` },
        { status: problem.status },
      );
    }
  }

  const group = planned.map((m) => ({
    scheduleId: m.scheduleId,
    unit: m.unit,
    jobId: m.running ? null : createJob(m.scheduleId).id,
    alreadyRunning: m.running,
  }));

  const toRun = group.flatMap((g) =>
    g.jobId ? [{ scheduleId: g.scheduleId, jobId: g.jobId }] : [],
  );
  if (toRun.length > 0) {
    setImmediate(() => {
      runGenerationGroup(toRun).catch(console.error);
    });
  }
  return NextResponse.json({ group });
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
  // schedule, so require an explicit unpublish first.
  if (scheduleRecord.status === "published") {
    return NextResponse.json(
      {
        error:
          "Cannot regenerate a published schedule. Unpublish it first to make changes.",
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
  const existingJob = activeJobFor(scheduleId);
  if (existingJob) {
    return NextResponse.json(
      { error: "Generation already in progress", jobId: existingJob.id },
      { status: 409 },
    );
  }

  // Create the job record
  const job = createJob(scheduleId);

  // Start generation in background after this response is sent
  setImmediate(() => {
    runGenerationJob(job.id, scheduleId).catch(console.error);
  });

  return NextResponse.json({ jobId: job.id });
}
