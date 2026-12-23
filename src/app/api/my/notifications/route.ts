import { datesInWords, formatDayRange } from "@/lib/date/display";
import { db } from "@/db";
import { notification } from "@/db/schema";
import { eq, and, isNull, desc } from "drizzle-orm";
import { NextResponse } from "next/server";
import { withoutClosedOpenShifts } from "@/lib/notifications/open-shift-outcome";
import {
  nurseWithoutStaff,
  nurseWithoutStaffResponse,
} from "@/lib/auth/nurse-scope";

/**
 * Nurse-facing notifications. Identity comes from the x-staff-id header the
 * middleware attaches. When AUTH_ENABLED is off the header is absent — the
 * `staffId` query param is accepted as a dev fallback so the surface still works
 * in open mode. A nurse only ever sees their own notifications: the param is
 * never read for a nurse, and one with no staff record is refused.
 */
function resolveStaffId(request: Request): string | null {
  const role = request.headers.get("x-user-role");
  const headerStaffId = request.headers.get("x-staff-id");
  if (role === "nurse") return headerStaffId;
  // AUTH off / manager preview: allow an explicit staffId hint.
  const { searchParams } = new URL(request.url);
  return headerStaffId ?? searchParams.get("staffId");
}

// GET — latest 50 notifications for the caller + unread count. A notice about an
// open shift that is no longer open is left out of both.
export async function GET(request: Request) {
  if (nurseWithoutStaff(request)) return nurseWithoutStaffResponse();
  const staffId = resolveStaffId(request);
  if (!staffId) {
    return NextResponse.json({ notifications: [], unreadCount: 0 });
  }

  const notifications = withoutClosedOpenShifts(
    db
      .select()
      .from(notification)
      .where(eq(notification.staffId, staffId))
      .orderBy(desc(notification.createdAt))
      .all(),
  )
    .slice(0, 50)
    // Messages sent before 24 Dec 2026 hold dates as 2027-01-08.
    .map((n) => ({
      ...n,
      body:
        n.body &&
        // The days of a leave, or a schedule's period.
        (n.type === "leave_decided"
          ? datesInWords(n.body, formatDayRange)
          : datesInWords(n.body)),
    }));

  const unreadCount = notifications.filter((n) => n.readAt === null).length;

  return NextResponse.json({ notifications, unreadCount });
}

// PUT — { action: "mark-all-read" } sets readAt=now on the caller's unread rows.
export async function PUT(request: Request) {
  if (nurseWithoutStaff(request)) return nurseWithoutStaffResponse();
  const staffId = resolveStaffId(request);
  if (!staffId) {
    return NextResponse.json({ error: "No staff identity" }, { status: 400 });
  }

  const body = await request.json().catch(() => ({}));
  if (body?.action !== "mark-all-read") {
    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  }

  db.update(notification)
    .set({ readAt: new Date().toISOString() })
    .where(and(eq(notification.staffId, staffId), isNull(notification.readAt)))
    .run();

  return NextResponse.json({ success: true });
}
