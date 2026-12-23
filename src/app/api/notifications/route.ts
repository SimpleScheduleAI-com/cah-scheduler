import { db } from "@/db";
import {
  staffLeave,
  openShift,
  callout,
  staff,
  prnAvailability,
  unit,
  schedule,
  assignment,
} from "@/db/schema";
import { STILL_OPEN_STATUSES } from "@/lib/coverage/open-shift-status";
import { PRN_TEMPLATE_SCHEDULE_ID } from "@/lib/prn-availability";
import {
  eq,
  inArray,
  notInArray,
  count,
  countDistinct,
  and,
  ne,
  desc,
} from "drizzle-orm";
import { NextResponse } from "next/server";
import { WORKING_STATUS_EXCLUDED } from "@/lib/staffing/working-status";
import { readySwapCount } from "@/lib/swap/swap-request-state";

export async function GET() {
  const pendingLeave = db
    .select({ count: count() })
    .from(staffLeave)
    .where(eq(staffLeave.status, "pending"))
    .get();

  const pendingOpenShifts = db
    .select({ count: count() })
    .from(openShift)
    .where(inArray(openShift.status, [...STILL_OPEN_STATUSES]))
    .get();

  const openCallouts = db
    .select({ count: count() })
    .from(callout)
    .where(eq(callout.status, "open"))
    .get();

  const prnStaff = db
    .select({ id: staff.id })
    .from(staff)
    .where(and(eq(staff.isActive, true), eq(staff.employmentType, "per_diem")))
    .all();

  const submittedPrnIds = new Set(
    db
      .select({ staffId: prnAvailability.staffId })
      .from(prnAvailability)
      .all()
      .map((r) => r.staffId),
  );
  const prnMissingCount = prnStaff.filter(
    (s) => !submittedPrnIds.has(s.id),
  ).length;

  // Onboarding progress — drives the sidebar "next step" beacon until the
  // manager completes one full cycle (first published schedule).
  const staffCount = db
    .select({ count: count() })
    .from(staff)
    .where(eq(staff.isActive, true))
    .get();
  const unitsCount = db
    .select({ count: count() })
    .from(unit)
    .where(eq(unit.isActive, true))
    .get();
  // The import's archived "PRN Import Template" schedule is a database anchor,
  // not a schedule the manager made: it never counts in the guide.
  const scheduleCount = db
    .select({ count: count() })
    .from(schedule)
    .where(ne(schedule.id, PRN_TEMPLATE_SCHEDULE_ID))
    .get();
  const publishedCount = db
    .select({ count: count() })
    .from(schedule)
    .where(
      and(
        eq(schedule.status, "published"),
        ne(schedule.id, PRN_TEMPLATE_SCHEDULE_ID),
      ),
    )
    .get();
  // Schedules that have at least one working assignment — i.e. generation has
  // been run. Records kept as history (cancelled, given away) do not count.
  const working = notInArray(assignment.status, [...WORKING_STATUS_EXCLUDED]);
  const generatedCount = db
    .select({ count: countDistinct(assignment.scheduleId) })
    .from(assignment)
    .where(working)
    .get();

  // Every non-archived schedule (the PRN template aside), newest created first:
  // this is the whole list, not one per unit. With one unit its first entry
  // drives the first-cycle guide's S3/S4 stages. hasAssignments keys on *this*
  // schedule's own rows, so a fresh empty schedule stays at "generate" even if
  // an older schedule already has assignments. With several units the first
  // entry of each unit is that unit's newest schedule, and the guide follows the
  // one furthest from done (an empty draft, then a generated draft, then a
  // published one), so it never says "published" while a unit still has nothing.
  const newestFirst = db
    .select({
      id: schedule.id,
      status: schedule.status,
      unit: schedule.unit,
    })
    .from(schedule)
    .where(
      and(
        ne(schedule.status, "archived"),
        ne(schedule.id, PRN_TEMPLATE_SCHEDULE_ID),
      ),
    )
    .orderBy(desc(schedule.createdAt), desc(schedule.id))
    .all();
  let newestSchedule: (typeof newestFirst)[number] | undefined = newestFirst[0];
  if ((unitsCount?.count ?? 0) > 1) {
    const seenUnits = new Set<string>();
    const unitNewest = newestFirst.filter((s) => {
      if (seenUnits.has(s.unit)) return false;
      seenUnits.add(s.unit);
      return true;
    });
    const withAssignments = new Set(
      db
        .select({ id: assignment.scheduleId })
        .from(assignment)
        .where(working)
        .all()
        .map((r) => r.id),
    );
    const progress = (s: (typeof unitNewest)[number]) =>
      s.status === "published" ? 2 : withAssignments.has(s.id) ? 1 : 0;
    // Stable sort: ties keep the newest-created first.
    newestSchedule = [...unitNewest].sort(
      (a, b) => progress(a) - progress(b),
    )[0];
  }

  let activeSchedule: {
    id: string;
    status: string;
    hasAssignments: boolean;
  } | null = null;
  if (newestSchedule) {
    const assignmentForSchedule = db
      .select({ count: count() })
      .from(assignment)
      .where(and(eq(assignment.scheduleId, newestSchedule.id), working))
      .get();
    activeSchedule = {
      id: newestSchedule.id,
      status: newestSchedule.status,
      hasAssignments: (assignmentForSchedule?.count ?? 0) > 0,
    };
  }

  return NextResponse.json({
    pendingLeaveCount: pendingLeave?.count ?? 0,
    openShiftsCount: pendingOpenShifts?.count ?? 0,
    openCallouts: openCallouts?.count ?? 0,
    pendingSwapsCount: readySwapCount(),
    prnMissingCount,
    onboarding: {
      staffCount: staffCount?.count ?? 0,
      unitsCount: unitsCount?.count ?? 0,
      scheduleCount: scheduleCount?.count ?? 0,
      generatedCount: generatedCount?.count ?? 0,
      publishedCount: publishedCount?.count ?? 0,
      activeSchedule,
    },
  });
}
