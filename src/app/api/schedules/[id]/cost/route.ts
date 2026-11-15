import { db } from "@/db";
import { schedule } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { scheduleCost } from "@/lib/cost/schedule-cost";
import { laborCostToJson } from "@/lib/cost/labor-cost";

/**
 * The estimated labour cost of a schedule. Manager-only: this path is not in
 * NURSE_RULES (src/lib/auth/roles.ts), so a signed-in nurse is refused before
 * the handler runs. Dollar figures are served only from routes like this one.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const sched = db
    .select({ id: schedule.id })
    .from(schedule)
    .where(eq(schedule.id, id))
    .get();
  if (!sched) {
    return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
  }
  return NextResponse.json(laborCostToJson(scheduleCost(id)));
}
