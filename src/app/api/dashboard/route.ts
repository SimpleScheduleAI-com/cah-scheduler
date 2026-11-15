import { db } from "@/db";
import {
  staff,
  schedule,
  shift,
  assignment,
  callout,
  exceptionLog,
  shiftDefinition,
  staffLeave,
  openShift,
  prnAvailability,
  unit,
  shiftSwapRequest,
} from "@/db/schema";
import { eq, desc, inArray, or, and, gt, count, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  loadStaffingInputs,
  needForShiftRow,
  isWorkingStatus,
} from "@/lib/staffing/load";
import { computeCoverage } from "@/lib/staffing/coverage";
import { isUnschedulable } from "@/lib/staffing/unit-qualification";

export async function GET() {
  // Active staff count
  const activeStaff = db
    .select()
    .from(staff)
    .where(eq(staff.isActive, true))
    .all();

  // Active staff who can be scheduled nowhere: no home unit and no
  // cross-trained unit (agency staff exempt).
  // A home unit that names no current unit counts as none.
  const storedUnitNames = db
    .select({ name: unit.name })
    .from(unit)
    .all()
    .map((u) => u.name);
  const unschedulableStaffCount = activeStaff.filter((s) =>
    isUnschedulable(s, storedUnitNames),
  ).length;

  const totalFTE = activeStaff.reduce((sum, s) => sum + s.fte, 0);

  // Current/latest schedule — exclude archived (e.g. the PRN import template)
  const latestSchedule = db
    .select()
    .from(schedule)
    .where(ne(schedule.status, "archived"))
    .orderBy(desc(schedule.startDate))
    .limit(1)
    .get();

  let understaffedShifts = 0;
  let overstaffedShifts = 0;
  let totalShifts = 0;
  let totalAssignments = 0;
  let totalSlots = 0;
  let filledSlots = 0;

  if (latestSchedule) {
    const shifts = db
      .select({
        id: shift.id,
        shiftType: shiftDefinition.shiftType,
        requiredStaffCount: shift.requiredStaffCount,
        requiresChargeNurse: shift.requiresChargeNurse,
        acuityExtraStaff: shift.acuityExtraStaff,
        censusBandId: shift.censusBandId,
        acuityLevel: shift.acuityLevel,
        actualCensus: shift.actualCensus,
        defRequiredStaff: shiftDefinition.requiredStaffCount,
        defRequiresCharge: shiftDefinition.requiresChargeNurse,
        defCountsTowardStaffing: shiftDefinition.countsTowardStaffing,
        defUnit: shiftDefinition.unit,
      })
      .from(shift)
      .innerJoin(
        shiftDefinition,
        eq(shift.shiftDefinitionId, shiftDefinition.id),
      )
      .where(eq(shift.scheduleId, latestSchedule.id))
      .all();

    totalShifts = shifts.length;

    // Band and unit-floor numbers are loaded once; the need for each shift
    // comes from the one shared calculation.
    const staffingInputs = loadStaffingInputs();

    // Load all assignments for this schedule in one query (avoids N+1). The
    // staff role is needed because coverage is by role, not by headcount.
    const shiftIds = shifts.map((s) => s.id);
    const allAssignments =
      shiftIds.length > 0
        ? db
            .select({
              shiftId: assignment.shiftId,
              status: assignment.status,
              role: staff.role,
            })
            .from(assignment)
            .innerJoin(staff, eq(assignment.staffId, staff.id))
            .where(inArray(assignment.shiftId, shiftIds))
            .all()
        : [];

    // Only count working assignments — exclude cancelled (leave), called_out
    // and swapped.
    const rolesByShift = new Map<string, string[]>();
    for (const a of allAssignments) {
      if (!isWorkingStatus(a.status)) continue;
      const list = rolesByShift.get(a.shiftId) ?? [];
      list.push(a.role);
      rolesByShift.set(a.shiftId, list);
    }

    for (const s of shifts) {
      const roles = rolesByShift.get(s.id) ?? [];
      totalAssignments += roles.length;
      // Shifts that do not count toward staffing (e.g. on-call) stay out of
      // fill rate, understaffed and overstaffed.
      if (!s.defCountsTowardStaffing) continue;

      const need = needForShiftRow(
        {
          shiftType: s.shiftType,
          unit: s.defUnit,
          requiredStaffCount: s.requiredStaffCount,
          defRequiredStaffCount: s.defRequiredStaff,
          acuityExtraStaff: s.acuityExtraStaff,
          censusBandId: s.censusBandId,
          acuityLevel: s.acuityLevel,
          actualCensus: s.actualCensus,
          requiresChargeNurse: s.requiresChargeNurse,
          defRequiresChargeNurse: s.defRequiresCharge,
        },
        staffingInputs,
      );
      const coverage = computeCoverage(roles, need);
      totalSlots += need.total;
      filledSlots += need.total - coverage.shortTotal;
      if (coverage.shortTotal > 0) understaffedShifts++;
      else if (coverage.surplus > 0) overstaffedShifts++;
    }
  }

  // Open callouts
  const openCallouts = db
    .select()
    .from(callout)
    .where(eq(callout.status, "open"))
    .all();

  // Pending swap requests
  const pendingSwapsCount =
    db
      .select({ cnt: count() })
      .from(shiftSwapRequest)
      .where(eq(shiftSwapRequest.status, "pending"))
      .get()?.cnt ?? 0;

  // Pending leave requests
  const pendingLeaveCount =
    db
      .select({ cnt: count() })
      .from(staffLeave)
      .where(eq(staffLeave.status, "pending"))
      .get()?.cnt ?? 0;

  // Open shifts needing manager action (posted but unfilled)
  const openShiftsCount =
    db
      .select({ cnt: count() })
      .from(openShift)
      .where(
        or(
          eq(openShift.status, "pending_approval"),
          eq(openShift.status, "approved"),
        ),
      )
      .get()?.cnt ?? 0;

  // Active units count (for Getting Started checklist)
  const unitsCount =
    db.select({ cnt: count() }).from(unit).where(eq(unit.isActive, true)).get()
      ?.cnt ?? 0;

  // PRN staff who haven't submitted availability for the current schedule
  let prnMissingCount = 0;
  if (latestSchedule) {
    const prnStaff = db
      .select({ id: staff.id })
      .from(staff)
      .where(
        and(eq(staff.isActive, true), eq(staff.employmentType, "per_diem")),
      )
      .all();

    // Imported availability uses a fixed template schedule ID, not the actual schedule ID.
    // Match what the PRN Availability page does: check if the staff member has any record at all.
    const submittedIds = new Set(
      db
        .select({ staffId: prnAvailability.staffId })
        .from(prnAvailability)
        .all()
        .map((r) => r.staffId),
    );
    prnMissingCount = prnStaff.filter((s) => !submittedIds.has(s.id)).length;
  }

  // Schedule ending soon: warn if ≤7 days remain AND no next schedule exists yet
  let scheduleEndingSoon: { daysUntilEnd: number } | null = null;
  let scheduleEnded: { endDate: string; daysAgo: number } | null = null;
  if (latestSchedule) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const endDate = new Date(latestSchedule.endDate + "T00:00:00");
    const daysUntilEnd = Math.ceil(
      (endDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
    );

    if (daysUntilEnd >= 0 && daysUntilEnd <= 7) {
      const nextSchedule = db
        .select({ id: schedule.id })
        .from(schedule)
        .where(gt(schedule.startDate, latestSchedule.endDate))
        .get();
      if (!nextSchedule) {
        scheduleEndingSoon = { daysUntilEnd };
      }
    } else if (daysUntilEnd < 0) {
      // The most recent period is over and nothing follows it. This must be
      // the loudest state, not a silent one — the day after a schedule ends
      // is exactly when swaps, callouts, and practice mode all go dark
      // (founder-reported live gap, 2026-08-31).
      scheduleEnded = {
        endDate: latestSchedule.endDate,
        daysAgo: -daysUntilEnd,
      };
    }
  }

  // Recent audit entries
  const recentAudit = db
    .select()
    .from(exceptionLog)
    .orderBy(desc(exceptionLog.createdAt))
    .limit(10)
    .all();

  return NextResponse.json({
    staffCount: activeStaff.length,
    totalFTE,
    scheduleInfo: latestSchedule
      ? {
          id: latestSchedule.id,
          name: latestSchedule.name,
          status: latestSchedule.status,
          startDate: latestSchedule.startDate,
          endDate: latestSchedule.endDate,
        }
      : null,
    totalShifts,
    totalAssignments,
    totalSlots,
    // places filled by the right kind of person: totalSlots minus what is short
    filledSlots,
    fillRate: totalSlots > 0 ? Math.round((filledSlots / totalSlots) * 100) : 0,
    understaffedShifts,
    overstaffedShifts,
    openCallouts: openCallouts.length,
    pendingSwapsCount,
    pendingLeaveCount,
    openShiftsCount,
    prnMissingCount,
    unschedulableStaffCount,
    scheduleEndingSoon,
    scheduleEnded,
    unitsCount,
    recentAudit,
  });
}
