import { NextResponse } from "next/server";
import { prnWithoutDates } from "@/lib/staffing/prn-readiness";

/** Per-diem staff who offered no date for the period being prepared (managers only). */
export async function GET() {
  return NextResponse.json(prnWithoutDates());
}
