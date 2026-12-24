import { NextResponse } from "next/server";

/**
 * A nurse session whose sign-in has no staff record: the middleware sets
 * x-user-role "nurse" but no x-staff-id. Handlers that scope a nurse to her own
 * rows by x-staff-id must refuse her, never fall back to the staff id in the
 * body or query (that would let her act as anyone). A manager, or sign-in off
 * (no headers at all), is not a nurse and is unaffected.
 */
export function nurseWithoutStaff(request: Request): boolean {
  return (
    request.headers.get("x-user-role") === "nurse" &&
    !request.headers.get("x-staff-id")
  );
}

/** The 403 a handler returns when `nurseWithoutStaff` is true. */
export function nurseWithoutStaffResponse() {
  return NextResponse.json(
    { error: "Your sign-in is not linked to a staff record." },
    { status: 403 },
  );
}

/**
 * The staff id of the nurse whose own session this is, or null for everybody
 * else: a manager (also one whose sign-in has a staff record), the open manager
 * pages, sign-in off. Only the middleware sets these headers from the session.
 */
export function signedInNurse(request: Request): string | null {
  return request.headers.get("x-user-role") === "nurse"
    ? request.headers.get("x-staff-id") || null
    : null;
}
