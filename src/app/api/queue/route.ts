import { NextResponse } from "next/server";
import { loadManagerQueue } from "@/lib/queue/manager-queue";

/** GET /api/queue: what waits for the manager. Managers only; it writes nothing. */
export async function GET() {
  return NextResponse.json(loadManagerQueue());
}
