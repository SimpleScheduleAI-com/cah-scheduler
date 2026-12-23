import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { schedule } from "@/db/schema";
import { buildContext } from "@/lib/engine/rule-engine";
import { schedulesReadOf } from "@/lib/history/fairness-history";
import { loadHistorySchedules } from "@/lib/history/load-real-work";
import { draftsPassedOver } from "@/lib/history/record-schedules";
import { historyLine } from "@/lib/scenarios/variant-wording";

/**
 * GET /api/schedules/[id]/history: which earlier schedules a build of this one
 * reads for weekends in a row (1.34.0), as of now, for the screen where it is
 * generated. The record itself is the one the build would load.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const exists = db.select().from(schedule).where(eq(schedule.id, id)).get();
  if (!exists)
    return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
  const { fairnessHistory } = buildContext(id);
  const schedules = fairnessHistory ? schedulesReadOf(fairnessHistory) : [];
  const passedOver = fairnessHistory
    ? draftsPassedOver(loadHistorySchedules(), exists, fairnessHistory.from)
    : null;
  const line = [historyLine({ schedules }), passedOver]
    .filter(Boolean)
    .join(". ");
  return NextResponse.json({ schedules, line: line || null });
}
