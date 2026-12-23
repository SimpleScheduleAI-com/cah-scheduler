import { db } from "@/db";
import { prnAvailability, staff } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  nurseWithoutStaff,
  nurseWithoutStaffResponse,
} from "@/lib/auth/nurse-scope";
import {
  availabilityErrorResponse,
  nurseCaller,
  saveAvailability,
} from "@/lib/staffing/prn-save";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const scheduleId = searchParams.get("scheduleId");
  const queryStaffId = searchParams.get("staffId");

  // A nurse only ever sees THEIR OWN availability: force the staffId filter to
  // their identity whatever the query says (same pattern as GET
  // /api/staff-leave). A nurse with no staff id sees nothing. Managers (or
  // AUTH_ENABLED off) keep the query-param behavior.
  const role = request.headers.get("x-user-role");
  const callerStaffId = request.headers.get("x-staff-id");
  if (role === "nurse" && !callerStaffId) {
    return NextResponse.json([]);
  }
  const staffId =
    role === "nurse" && callerStaffId ? callerStaffId : queryStaffId;

  const conditions = [];

  if (scheduleId) {
    conditions.push(eq(prnAvailability.scheduleId, scheduleId));
  }
  if (staffId) {
    conditions.push(eq(prnAvailability.staffId, staffId));
  }

  const query = db
    .select({
      id: prnAvailability.id,
      staffId: prnAvailability.staffId,
      staffFirstName: staff.firstName,
      staffLastName: staff.lastName,
      scheduleId: prnAvailability.scheduleId,
      availableDates: prnAvailability.availableDates,
      notes: prnAvailability.notes,
      submittedAt: prnAvailability.submittedAt,
      createdAt: prnAvailability.createdAt,
    })
    .from(prnAvailability)
    .leftJoin(staff, eq(prnAvailability.staffId, staff.id));

  if (conditions.length > 0) {
    const results = query.where(and(...conditions)).all();
    return NextResponse.json(results);
  }

  return NextResponse.json(query.all());
}

export async function POST(request: Request) {
  if (nurseWithoutStaff(request)) return nurseWithoutStaffResponse();
  const body = await request.json().catch(() => null);

  // Ownership (mirrors POST /api/staff-leave): a nurse may only submit their
  // OWN availability, so staffId is forced to the caller's identity. Managers
  // (and AUTH_ENABLED off) submit on behalf of any PRN nurse using body.staffId.
  const callerStaffId = nurseCaller(request);
  try {
    const { row, created } = saveAvailability({
      staffId: callerStaffId ?? body?.staffId,
      body,
      callerStaffId,
    });
    return NextResponse.json(row, { status: created ? 201 : 200 });
  } catch (err) {
    return availabilityErrorResponse(err);
  }
}
