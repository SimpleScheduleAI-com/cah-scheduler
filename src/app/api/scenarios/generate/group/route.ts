import { db } from "@/db";
import { generationJob } from "@/db/schema";
import { desc, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  EARLIER_UNIT_NOTE,
  groupForSchedule,
} from "@/lib/engine/scheduler/group";

/**
 * The schedules "Generate all units for these dates" would generate from this
 * one (draft schedules with exactly the same dates, tightest unit first), each
 * with its latest generation job. The pages show the all-units button only
 * when there is more than one, and read the progress and outcome of a group
 * run from here.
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

  const group = groupForSchedule(scheduleId);
  const members = group.map((m, i) => {
    const job = db
      .select()
      .from(generationJob)
      .where(eq(generationJob.scheduleId, m.scheduleId))
      .orderBy(desc(sql`rowid`))
      .limit(1)
      .get();
    return {
      scheduleId: m.scheduleId,
      unit: m.unit,
      // Null when the unit has need but no qualified staff (infinite).
      tightness: Number.isFinite(m.tightness) ? m.tightness : null,
      job: job
        ? {
            jobId: job.id,
            status: job.status,
            progress: job.progress,
            currentPhase: job.currentPhase,
            error: job.error,
          }
        : null,
      // Said of every unit but the last one generated, once its job completed.
      note:
        i < group.length - 1 && job?.status === "completed"
          ? EARLIER_UNIT_NOTE
          : null,
    };
  });
  return NextResponse.json({ members });
}
