import { NextResponse } from "next/server";
import { loadNotListed } from "@/lib/coverage/not-listed-load";

/**
 * What the number on the Open Shifts page leaves out. Its own address, because
 * GET /api/open-shifts can reopen a request while it lists them; this only reads.
 */
export async function GET() {
  return NextResponse.json(loadNotListed());
}
