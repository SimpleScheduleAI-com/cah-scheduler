import { db } from "@/db";
import { shift, shiftDefinition, assignment, staff } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  loadStaffingInputs,
  needForShiftRow,
  isWorkingStatus,
} from "@/lib/staffing/load";
import { computeCoverage, formatCounts } from "@/lib/staffing/coverage";

export interface StaffingSnapshot {
  /** people working the shift (cancelled, called out and swapped excluded) */
  assigned: number;
  /** places the shift needs, all roles (need.total) */
  required: number;
  /** assigned - required. Positive = excess staff, negative = short. */
  delta: number;
  /** what is short by role, e.g. "1 RN, 1 LVN"; null when nothing is short */
  shortByRole: string | null;
}

/**
 * Current staffing position for one shift: how many people are actually on it
 * versus how many places it needs right now, and which roles are short.
 *
 * Need and coverage come from the same shared calculation the dashboard, the
 * schedule page and the Minimum Staff rule use — cancelled, called_out and
 * swapped assignments are excluded — so an audit line can never disagree with
 * the number the manager sees on screen.
 */
export function getStaffingSnapshot(shiftId: string): StaffingSnapshot | null {
  const s = db.select().from(shift).where(eq(shift.id, shiftId)).get();
  if (!s) return null;

  const def = db
    .select()
    .from(shiftDefinition)
    .where(eq(shiftDefinition.id, s.shiftDefinitionId))
    .get();
  if (!def) return null;

  const need = needForShiftRow(
    {
      shiftType: def.shiftType,
      unit: def.unit,
      requiredStaffCount: s.requiredStaffCount,
      defRequiredStaffCount: def.requiredStaffCount,
      acuityExtraStaff: s.acuityExtraStaff,
      censusBandId: s.censusBandId,
      acuityLevel: s.acuityLevel,
      actualCensus: s.actualCensus,
      requiresChargeNurse: s.requiresChargeNurse,
      defRequiresChargeNurse: def.requiresChargeNurse,
    },
    loadStaffingInputs(),
  );

  const rows = db
    .select({ status: assignment.status, role: staff.role })
    .from(assignment)
    .innerJoin(staff, eq(assignment.staffId, staff.id))
    .where(eq(assignment.shiftId, shiftId))
    .all();
  const roles = rows
    .filter((a) => isWorkingStatus(a.status))
    .map((a) => a.role);
  const coverage = computeCoverage(roles, need);

  return {
    assigned: roles.length,
    required: need.total,
    delta: roles.length - need.total,
    shortByRole: coverage.shortTotal > 0 ? formatCounts(coverage.short) : null,
  };
}

/**
 * One-sentence staffing consequence, for appending to an audit description.
 *
 * Why this exists: an audit reader seeing "Census tier changed from yellow to
 * blue" cannot tell whether that mattered. Stating the resulting position — and
 * naming excess staff explicitly — is what makes the trail useful months later,
 * and is what ties a later send-home back to the census decision that caused it.
 *
 * Returns "" when the shift can't be resolved, so callers can append safely.
 */
export function describeStaffing(shiftId: string): string {
  const snap = getStaffingSnapshot(shiftId);
  if (!snap) return "";
  const { assigned, required, delta, shortByRole } = snap;
  // A shift short of a role is never "matching" or "excess", whatever the
  // headcount says.
  if (shortByRole !== null) {
    return ` — now ${assigned} assigned / ${required} required (short ${shortByRole})`;
  }
  // With no role short, assigned >= required (everyone working fills at most
  // one place), so delta is never negative here.
  const position =
    delta > 0
      ? `${delta} over requirement — excess staff, candidate for flex-home/VTO`
      : "staffing matches requirement";
  return ` — now ${assigned} assigned / ${required} required (${position})`;
}
