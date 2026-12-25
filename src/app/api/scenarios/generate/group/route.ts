import { db } from "@/db";
import { assignment, generationJob, schedule } from "@/db/schema";
import { and, count, desc, eq, notInArray, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { GENERATION_FAILED, plainStoredError } from "@/lib/plain-error";
import {
  EARLIER_UNIT_NOTE,
  groupDetailForSchedule,
} from "@/lib/engine/scheduler/group";
import { reportedJob } from "@/lib/schedules/generation-status";
import { waitingRequestCount } from "@/lib/schedules/waiting-requests";
import { WORKING_STATUS_EXCLUDED } from "@/lib/staffing/working-status";
import {
  preflightProblem,
  skippedText,
} from "@/lib/schedules/generation-preflight";

/**
 * What "Generate all units for these dates" would generate from this schedule:
 * one draft per unit with exactly these dates (the schedule itself for its own
 * unit, the newest draft for each other unit), tightest unit first, each with
 * its latest generation job, how many worked assignments it holds, and, for a unit
 * with no staff or no shifts, why it would be skipped. A unit's other drafts
 * with these dates are listed as `leftAlone`. The pages show the all-units
 * button only when there is more than one member, ask first when a member
 * already holds assignments, and read the progress and outcome of a group run
 * from here. A job nobody is working on any more is reported as failed.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const scheduleId = searchParams.get("scheduleId");
  if (!scheduleId) {
    return NextResponse.json(
      { error: "scheduleId query parameter required" },
      { status: 400 },
    );
  }

  const { members: group, leftAlone } = groupDetailForSchedule(scheduleId);
  const rows = group.map((m) => {
    const latest = db
      .select()
      .from(generationJob)
      .where(eq(generationJob.scheduleId, m.scheduleId))
      .orderBy(desc(sql`rowid`))
      .limit(1)
      .get();
    return { m, job: latest ? reportedJob(latest) : undefined };
  });

  // The "made earlier" note goes on every unit whose latest job completed,
  // except the one that completed last: only that one saw all the others.
  let lastCompletedAt: string | null = null;
  let lastCompletedIndex = -1;
  rows.forEach(({ job }, i) => {
    if (job?.status !== "completed") return;
    const at = job.completedAt ?? "";
    if (lastCompletedAt === null || at >= lastCompletedAt) {
      lastCompletedAt = at;
      lastCompletedIndex = i;
    }
  });

  const members = rows.map(({ m, job }, i) => {
    const active = job?.status === "pending" || job?.status === "running";
    const record = active
      ? undefined
      : db.select().from(schedule).where(eq(schedule.id, m.scheduleId)).get();
    const problem = record ? preflightProblem(record) : null;
    return {
      scheduleId: m.scheduleId,
      name: m.name,
      unit: m.unit,
      // Null when the unit has need but no qualified staff (infinite).
      tightness: Number.isFinite(m.tightness) ? m.tightness : null,
      assignmentCount:
        db
          .select({ n: count() })
          .from(assignment)
          .where(
            and(
              eq(assignment.scheduleId, m.scheduleId),
              notInArray(assignment.status, [...WORKING_STATUS_EXCLUDED]),
            ),
          )
          .get()?.n ?? 0,
      waitingRequests: waitingRequestCount(m.scheduleId),
      // Why this unit would get no job (no staff, no shifts), else null.
      skipped: problem ? skippedText(m.unit, problem) : null,
      job: job
        ? {
            jobId: job.id,
            createdAt: job.createdAt,
            status: job.status,
            progress: job.progress,
            currentPhase: job.currentPhase,
            error: plainStoredError(job.error, GENERATION_FAILED),
          }
        : null,
      note:
        job?.status === "completed" && i !== lastCompletedIndex
          ? EARLIER_UNIT_NOTE
          : null,
    };
  });
  return NextResponse.json({ members, leftAlone });
}
