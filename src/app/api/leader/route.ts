import { NextResponse } from "next/server";
import { loadLeaderSummary } from "@/lib/leader/leader-summary";

/**
 * GET /api/leader[?period=<start>_<end>]: one period of the hospital for a
 * leader. Managers only, as for every figure in dollars; it writes nothing.
 */
export async function GET(request: Request) {
  const period = new URL(request.url).searchParams.get("period");
  return NextResponse.json(loadLeaderSummary(period));
}
