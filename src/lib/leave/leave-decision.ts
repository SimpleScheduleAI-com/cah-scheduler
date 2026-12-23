/** What may be done to a leave request, and how a refusal is answered. */
import { NextResponse } from "next/server";
import { shownLeaveStatus } from "@/lib/leave/leave-status";

/** Thrown inside the write's transaction: nothing is saved, the manager reads why. */
export class LeaveRefused extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}

/** The answer for an error thrown while a leave was being saved. */
export function leaveErrorResponse(err: unknown): NextResponse {
  if (err instanceof LeaveRefused)
    return NextResponse.json({ error: err.message }, { status: err.status });
  console.error("[staff-leave] not saved", err);
  return NextResponse.json(
    {
      error:
        "The leave could not be saved. Nothing was changed. Please try again.",
    },
    { status: 500 },
  );
}

/** Only a waiting request can be decided or edited. Call it inside the transaction. */
export function assertPending(
  leave: { status: string; approvedAt?: string | null } | undefined,
): void {
  if (!leave) throw new LeaveRefused("Leave not found", 404);
  if (leave.status !== "pending")
    throw new LeaveRefused(
      `This leave request was already ${shownLeaveStatus(leave)}, so it cannot be changed.`,
    );
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Why these dates cannot be a leave period, or null. */
export function leaveDatesProblem(
  startDate: unknown,
  endDate: unknown,
): string | null {
  if (
    typeof startDate !== "string" ||
    typeof endDate !== "string" ||
    !DATE_PATTERN.test(startDate) ||
    !DATE_PATTERN.test(endDate)
  )
    return "Start and end dates are required.";
  if (endDate < startDate) return "End date must be on or after start date.";
  return null;
}
