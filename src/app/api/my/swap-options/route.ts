import { db } from "@/db";
import { staff, assignment, shift, shiftDefinition } from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { hospitalToday } from "@/lib/date/hospital-time";
import { addDays } from "@/lib/date/week";
import { SWAP_DAYS_AHEAD } from "@/lib/swap/window-words";
import { swapColleagues } from "@/lib/swap/swap-colleagues";
import {
  nurseWithoutStaff,
  nurseWithoutStaffResponse,
} from "@/lib/auth/nurse-scope";

/**
 * GET /api/my/swap-options?assignmentId=<myAssignmentId>
 *
 * Nurse-facing. Given the session nurse and one of their own assignments,
 * returns the colleagues the shift can be swapped with and their shifts it can
 * be swapped for (`swapColleagues`, the manager's list too), in published
 * schedules over the next SWAP_DAYS_AHEAD days. Minimal payload, no sensitive fields.
 *
 * Ownership: the requesting nurse is identified from the x-staff-id header (set
 * by middleware when AUTH_ENABLED). The `assignmentId` must belong to that
 * nurse; a nurse cannot enumerate options for someone else's assignment, and a
 * nurse sign-in with no staff record is refused. When
 * AUTH_ENABLED is off, the header is absent and the assignment's own staffId is
 * used as the requester identity (dev/open mode).
 */
export async function GET(request: Request) {
  if (nurseWithoutStaff(request)) return nurseWithoutStaffResponse();
  const { searchParams } = new URL(request.url);
  const assignmentId = searchParams.get("assignmentId");

  if (!assignmentId) {
    return NextResponse.json(
      { error: "assignmentId query parameter is required" },
      { status: 400 },
    );
  }

  const myAssignment = db
    .select({ id: assignment.id, staffId: assignment.staffId })
    .from(assignment)
    .where(eq(assignment.id, assignmentId))
    .get();

  if (!myAssignment) {
    return NextResponse.json(
      { error: "Assignment not found" },
      { status: 404 },
    );
  }

  // Ownership: nurses may only request options for their OWN assignment.
  const role = request.headers.get("x-user-role");
  const callerStaffId = request.headers.get("x-staff-id");
  if (role === "nurse" && myAssignment.staffId !== callerStaffId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // The one list of possible swaps, here of what nurses can see: published
  // schedules, today to SWAP_DAYS_AHEAD days from now.
  const options = swapColleagues(
    assignmentId,
    addDays(hospitalToday(), SWAP_DAYS_AHEAD),
  )!;
  const rows = new Map(
    db
      .select({
        assignmentId: assignment.id,
        date: shift.date,
        shiftType: shiftDefinition.shiftType,
        startTime: shiftDefinition.startTime,
        endTime: shiftDefinition.endTime,
      })
      .from(assignment)
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .innerJoin(
        shiftDefinition,
        eq(shift.shiftDefinitionId, shiftDefinition.id),
      )
      .where(
        inArray(
          assignment.id,
          options.colleagues.flatMap((c) => c.assignmentIds),
        ),
      )
      .all()
      .map((r) => [r.assignmentId, r]),
  );
  const people = new Map(
    db
      .select({
        id: staff.id,
        firstName: staff.firstName,
        lastName: staff.lastName,
        role: staff.role,
      })
      .from(staff)
      .all()
      .map((s) => [s.id, s]),
  );

  return NextResponse.json(
    options.colleagues.map(({ staffId, assignmentIds }) => {
      const c = people.get(staffId)!;
      return {
        staffId,
        name: `${c.firstName} ${c.lastName}`,
        role: c.role,
        // In order of date and start time.
        assignments: assignmentIds.map((id) => rows.get(id)!),
      };
    }),
  );
}
