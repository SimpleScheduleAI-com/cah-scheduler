import { db } from "@/db";
import {
  staff,
  staffLeave,
  assignment,
  shift,
  shiftDefinition,
  prnAvailability,
  unit as unitTable,
} from "@/db/schema";
import { eq, and, ne, gte, lte } from "drizzle-orm";
import { weekBounds, isWeekend } from "@/lib/date/week";
import { canBeCharge } from "@/lib/staffing/qualifications";
import { shiftCostFor } from "@/lib/cost/labor-cost";
import {
  canWorkInUnit,
  resolveQualificationUnits,
} from "@/lib/staffing/unit-qualification";
import {
  ROLE_RANK,
  countWeekendsInSchedulePeriod,
  countConsecutiveDaysBefore,
} from "@/lib/coverage/staff-history";
import {
  SOURCE_BONUS,
  bestPickAdjustment,
  byCostOrder,
  countRecentPickups,
  sameLicenseAdjustment,
} from "@/lib/coverage/scoring";

// Re-export so callers that import weekBounds from this module keep working.
export { weekBounds };

// Max candidates returned (eligible first, then ineligible for visibility)
const MAX_ELIGIBLE = 3;
const MAX_INELIGIBLE = 3;

export interface ReplacementCandidate {
  staffId: string;
  firstName: string;
  lastName: string;
  role: string;
  employmentType: string;
  icuCompetencyLevel: number;
  isChargeNurseQualified: boolean;
  reliabilityRating: number;
  source: "float" | "per_diem" | "overtime" | "agency";
  isAvailable: boolean;
  wouldBeOvertime: boolean;
  isEligible: boolean;
  ineligibilityReasons: string[];
  reasons: string[]; // why this person is a good recommendation (favourable or neutral facts only)
  cautions: string[]; // points against this person (shown with a cross)
  score: number; // numeric rank (higher = better)
  hoursThisWeek: number; // hours already scheduled in the shift's calendar week
  // What this shift would cost with this person, on top of the hours she already has this
  // week. Null when she has no hourly rate. Manager screens only: never on a nurse-facing route.
  estimatedCost: number | null;
  overtimeHours: number; // hours of this shift beyond 40 for her; 0 when the rate is unknown
  restHoursBefore?: number; // hours of rest between candidate's last preceding shift and this one
  weekendsThisPeriod: number; // distinct weekends already worked in the current schedule period
  consecutiveDaysBeforeShift: number; // consecutive working days ending the day before the shift
}

function timeToMins(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + (m ?? 0);
}

function offsetDate(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function getEscalationOptions(
  shiftId: string,
  calledOutStaffId: string,
): ReplacementCandidate[] {
  // ── 1. Shift + definition ────────────────────────────────────────────────
  const shiftRow = db
    .select({
      id: shift.id,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
      durationHours: shiftDefinition.durationHours,
      shiftType: shiftDefinition.shiftType,
      unit: shiftDefinition.unit,
      scheduleId: shift.scheduleId,
    })
    .from(shift)
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(shift.id, shiftId))
    .get();
  if (!shiftRow) return [];

  // ── 2. Called-out nurse: role, competency level ──────────────────────────
  const calledOut = db
    .select({
      role: staff.role,
      icuCompetencyLevel: staff.icuCompetencyLevel,
    })
    .from(staff)
    .where(eq(staff.id, calledOutStaffId))
    .get();
  const calledOutRoleRank = ROLE_RANK[calledOut?.role ?? ""] ?? 0;
  const calledOutLevel = calledOut?.icuCompetencyLevel ?? 1;

  // ── 3. Was the called-out nurse the charge nurse on this shift? ──────────
  const calledOutAssignment = db
    .select({ isChargeNurse: assignment.isChargeNurse })
    .from(assignment)
    .where(
      and(
        eq(assignment.shiftId, shiftId),
        eq(assignment.staffId, calledOutStaffId),
      ),
    )
    .get();
  const chargeNurseRequired = calledOutAssignment?.isChargeNurse === true;

  // ── 4. All active staff (exclude called-out nurse) ───────────────────────
  const allStaff = db
    .select()
    .from(staff)
    .where(and(eq(staff.isActive, true), ne(staff.id, calledOutStaffId)))
    .all();

  // ── 5. Existing active assignments on this shift ─────────────────────────
  const existingAssignments = db
    .select({ staffId: assignment.staffId })
    .from(assignment)
    .where(eq(assignment.shiftId, shiftId))
    .all();
  const alreadyAssigned = new Set(existingAssignments.map((a) => a.staffId));

  // ── 6. Batch: assignments on D-1, D, D+1 (availability + rest check) ────
  const shiftDate = shiftRow.date;
  const prevDate = offsetDate(shiftDate, -1);
  const nextDate = offsetDate(shiftDate, 1);

  const nearbyRaw = db
    .select({
      staffId: assignment.staffId,
      status: assignment.status,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(and(gte(shift.date, prevDate), lte(shift.date, nextDate)))
    .all();

  // A callout means "not coming in that day" — track who called out of ANY
  // shift on the target date, so they are marked ineligible below instead of
  // being treated as free (fluidity review, 2026-08-15).
  const calledOutOnDate = new Set(
    nearbyRaw
      .filter((a) => a.status === "called_out" && a.date === shiftDate)
      .map((a) => a.staffId),
  );

  const nearbyByStaff = new Map<string, typeof nearbyRaw>();
  for (const a of nearbyRaw) {
    // Only shifts actually worked can occupy time or constrain rest —
    // called_out, cancelled and swapped rows are not this nurse's work.
    if (
      a.status === "called_out" ||
      a.status === "cancelled" ||
      a.status === "swapped"
    )
      continue;
    const list = nearbyByStaff.get(a.staffId) ?? [];
    list.push(a);
    nearbyByStaff.set(a.staffId, list);
  }

  // ── 7. Batch: weekly hours for OT determination ──────────────────────────
  const { weekStart, weekEnd } = weekBounds(shiftDate);
  const weeklyRaw = db
    .select({
      staffId: assignment.staffId,
      status: assignment.status,
      durationHours: shiftDefinition.durationHours,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(and(gte(shift.date, weekStart), lte(shift.date, weekEnd)))
    .all();

  const weeklyByStaff = new Map<string, number>();
  for (const a of weeklyRaw) {
    // swapped = given away — those hours belong to whoever took the shift.
    if (
      a.status === "called_out" ||
      a.status === "cancelled" ||
      a.status === "swapped"
    )
      continue;
    const prev = weeklyByStaff.get(a.staffId) ?? 0;
    weeklyByStaff.set(a.staffId, prev + (a.durationHours ?? 0));
  }

  // ── 8. Approved leaves covering the shift date ───────────────────────────
  const activeLeaves = db
    .select({ staffId: staffLeave.staffId })
    .from(staffLeave)
    .where(
      and(
        eq(staffLeave.status, "approved"),
        lte(staffLeave.startDate, shiftDate),
        gte(staffLeave.endDate, shiftDate),
      ),
    )
    .all();
  const onLeave = new Set(activeLeaves.map((l) => l.staffId));

  // ── 8b. PRN availability — per-diem nurses only work dates they OFFERED ──
  // Gap fix (2026-08-15): generation and the open-shift recommendations both
  // treat submitted PRN availability as a hard constraint, but this list
  // ranked per-diem nurses for any date. Union all records per staff (same
  // JSON-edge-case guard as the rule engine / find-candidates).
  const prnRows = db.select().from(prnAvailability).all();
  const prnAvailableByStaff = new Map<string, Set<string>>();
  for (const r of prnRows) {
    const set = prnAvailableByStaff.get(r.staffId) ?? new Set<string>();
    for (const d of (r.availableDates as string[]) ?? []) set.add(d);
    prnAvailableByStaff.set(r.staffId, set);
  }

  // ── 9. Shift timing (minutes from shiftDate midnight) ────────────────────
  const shiftStartMins = timeToMins(shiftRow.startTime);
  const shiftEndMins =
    shiftRow.endTime <= shiftRow.startTime
      ? timeToMins(shiftRow.endTime) + 24 * 60 // overnight: end is next calendar day
      : timeToMins(shiftRow.endTime);

  const candidates: ReplacementCandidate[] = [];

  // A nurse who is not trained for the shift's unit (home unit or cross-trained;
  // agency staff are exempt) is not a candidate at all, eligible or not.
  const unitNames = db
    .select({ name: unitTable.name })
    .from(unitTable)
    .all()
    .map((u) => u.name);

  for (const s of allStaff) {
    if (alreadyAssigned.has(s.id)) continue;

    const units = resolveQualificationUnits(s, unitNames);
    if (
      !canWorkInUnit(
        { employmentType: s.employmentType, ...units },
        shiftRow.unit,
      )
    )
      continue;

    const ineligibilityReasons: string[] = [];
    const reasons: string[] = [];
    const cautions: string[] = [];

    // ── Eligibility checks ─────────────────────────────────────────────────

    // Role compatibility — hard exclusion, not just ineligibility.
    // A CNA/LPN cannot perform RN duties regardless of circumstances; showing
    // them in any candidate list (even "ineligible") creates confusion for the
    // manager. Skip entirely rather than surfacing an unworkable option.
    const candidateRoleRank = ROLE_RANK[s.role] ?? 0;
    if (candidateRoleRank < calledOutRoleRank) continue;

    // Charge nurse requirement
    if (chargeNurseRequired && !canBeCharge(s)) {
      ineligibilityReasons.push(
        "Not charge nurse qualified — called-out nurse held charge role",
      );
    }

    // Approved leave
    if (onLeave.has(s.id)) {
      ineligibilityReasons.push("On approved leave");
    }

    // Called out of any shift on this date = not coming in today.
    if (calledOutOnDate.has(s.id)) {
      ineligibilityReasons.push("Called out of a shift this day");
    }

    // PRN availability — a per-diem nurse who did not offer this date is
    // ineligible (kept visible with the reason, per this list's
    // show-don't-hide design, rather than silently dropped).
    const offeredThisDate =
      s.employmentType !== "per_diem" ||
      (prnAvailableByStaff.get(s.id)?.has(shiftDate) ?? false);
    if (!offeredThisDate) {
      ineligibilityReasons.push("PRN — did not offer this date as available");
    }

    // Same-date availability
    const staffNearby = nearbyByStaff.get(s.id) ?? [];
    const isAvailable = !staffNearby.some((a) => a.date === shiftDate);

    // Adjacent-day rest (10 h minimum) + compute rest hours for display
    let restHoursBefore: number | undefined;
    if (isAvailable) {
      for (const a of staffNearby) {
        if (a.date === prevDate) {
          // Compute the gap from this D-1 assignment's end to the new shift start
          const aEndMins = timeToMins(a.endTime);
          const gap =
            a.endTime <= a.startTime
              ? shiftStartMins - aEndMins // overnight D-1 shift ends on D
              : 24 * 60 - aEndMins + shiftStartMins; // day shift ends on D-1
          if (gap < 10 * 60) {
            ineligibilityReasons.push(
              `Only ${Math.round(gap / 60)}h rest before this shift`,
            );
          }
          // Track minimum rest for display on eligible candidates
          if (restHoursBefore === undefined || gap / 60 < restHoursBefore) {
            restHoursBefore = gap / 60;
          }
        }
        if (a.date === nextDate) {
          // Check rest between this shift and the next-day assignment
          const nextStartFromD = timeToMins(a.startTime) + 24 * 60;
          const restMins = nextStartFromD - shiftEndMins;
          if (restMins < 10 * 60) {
            ineligibilityReasons.push(
              `Only ${Math.round(restMins / 60)}h rest after this shift`,
            );
          }
        }
      }
    }

    const isEligible = ineligibilityReasons.length === 0;

    // ── Hours + OT ────────────────────────────────────────────────────────
    const hoursThisWeek = weeklyByStaff.get(s.id) ?? 0;
    const wouldBeOvertime = hoursThisWeek + (shiftRow.durationHours ?? 12) > 40;
    // This shift's cost, on top of the hours she already has this week (the rate is on the
    // staff row read above).
    const shiftCost = shiftCostFor(
      s.hourlyRate ?? null,
      shiftRow.durationHours ?? 12,
      hoursThisWeek,
    );

    // ── Source classification ─────────────────────────────────────────────
    let source: ReplacementCandidate["source"];
    switch (s.employmentType) {
      case "float":
        source = "float";
        break;
      case "per_diem":
        source = "per_diem";
        break;
      case "agency":
        source = "agency";
        break;
      default:
        source = "overtime";
        break;
    }

    // ── Recommendation reasons ────────────────────────────────────────────
    switch (source) {
      case "float":
        reasons.push("Float pool — first choice for coverage");
        break;
      case "per_diem":
        // Only claim availability when it is actually on file — the reason
        // string used to assert this without any check (part of the gap fix).
        reasons.push(
          offeredThisDate
            ? "PRN staff — offered this date as available"
            : "PRN staff",
        );
        break;
      case "overtime":
        // Overtime/hours context is shown as a con in the UI — not a pro
        break;
      case "agency":
        cautions.push("Agency — last resort");
        break;
    }

    if (s.icuCompetencyLevel >= calledOutLevel) {
      reasons.push(
        `Level ${s.icuCompetencyLevel}/5 — matches or exceeds called-out nurse`,
      );
    } else {
      cautions.push(
        `Level ${s.icuCompetencyLevel}/5 — below called-out nurse (Level ${calledOutLevel})`,
      );
    }

    if (chargeNurseRequired && s.isChargeNurseQualified) {
      reasons.push("Charge nurse qualified — can cover charge role");
    }

    const licenseAdj = sameLicenseAdjustment(s.role, calledOut?.role);
    if (licenseAdj.reason) reasons.push(licenseAdj.reason);

    if (hoursThisWeek > 0) {
      reasons.push(`${hoursThisWeek}h scheduled this week`);
    } else {
      reasons.push("No other shifts this week");
    }

    if (s.reliabilityRating >= 4) {
      reasons.push(`Reliability ${s.reliabilityRating}/5`);
    }

    // ── Score ────────────────────────────────────────────────────────────
    //
    // Competency is the primary axis. A candidate's contribution from
    // competency is capped at the called-out nurse's level — there is no
    // large bonus for being significantly over-qualified. Being under-
    // qualified for the vacancy scores proportionally lower regardless of
    // employment tier, so a Level 3 float never outranks a Level 5 full-
    // timer for a Level 5 vacancy.
    //
    // Example (Level 5 called-out, available):
    //   Level 5 float:  5×10 + 30 + 50 = 130
    //   Level 4 float:  4×10 + 30 + 50 = 120   (float preferred by 10 pts)
    //   Level 5 OT:     5×10 + 10 + 50 = 110
    //   Level 3 float:  3×10 + 30 + 50 = 110   (ties with Level 5 OT)
    //
    const effectiveLevel = Math.min(s.icuCompetencyLevel, calledOutLevel);
    const overflowLevel = Math.max(0, s.icuCompetencyLevel - calledOutLevel);
    // Small overflow bonus — slight preference for over-qualified candidates
    const competencyScore = effectiveLevel * 10 + overflowLevel * 2;

    // Source preference (float still preferred when competency is equal,
    // but no longer able to dominate when there is a large level mismatch).
    // The bonus table is shared with find-candidates via scoring.ts.
    let score = competencyScore + (SOURCE_BONUS[source] ?? 0);
    if (isAvailable) score += 50;
    score += s.reliabilityRating * 3;
    if (chargeNurseRequired && s.isChargeNurseQualified) score += 15;
    if (source === "overtime" && !wouldBeOvertime) score += 10;
    score += licenseAdj.bonus;
    score += Math.max(0, 40 - hoursThisWeek) * 0.2; // prefer less-loaded staff

    // Fatigue + fairness + OT-cost adjustment — shared with the open-shift
    // ranker so both surfaces agree on what "better" means.
    const weekendsThisPeriod = countWeekendsInSchedulePeriod(
      s.id,
      shiftRow.scheduleId,
      shiftRow.date,
    );
    const consecutiveDaysBeforeShift = countConsecutiveDaysBefore(
      s.id,
      shiftRow.date,
    );
    const adj = bestPickAdjustment({
      restHoursBefore,
      consecutiveDaysBeforeShift,
      weekendsThisPeriod,
      shiftIsWeekend: isWeekend(shiftRow.date),
      recentPickups: countRecentPickups(s.id),
      hoursThisWeek,
      durationHours: shiftRow.durationHours ?? 12,
    });
    score += adj.delta;
    cautions.push(...adj.notes);

    candidates.push({
      staffId: s.id,
      firstName: s.firstName,
      lastName: s.lastName,
      role: s.role,
      employmentType: s.employmentType,
      icuCompetencyLevel: s.icuCompetencyLevel,
      isChargeNurseQualified: s.isChargeNurseQualified,
      reliabilityRating: s.reliabilityRating,
      source,
      isAvailable,
      wouldBeOvertime,
      isEligible,
      ineligibilityReasons,
      reasons,
      cautions,
      score,
      hoursThisWeek,
      estimatedCost: shiftCost ? shiftCost.cost : null,
      overtimeHours: shiftCost ? shiftCost.overtimeHours : 0,
      restHoursBefore,
      weekendsThisPeriod,
      consecutiveDaysBeforeShift,
    });
  }

  // ── Sort and limit ───────────────────────────────────────────────────────
  // Ordering rule, two steps.
  // 1. A nurse who can be assigned comes before one who is already working
  //    that day ("Busy" on the page, Assign switched off). A Busy nurse stays
  //    in the eligible group, so the manager sees she was considered, but she
  //    never takes one of the three places from somebody who can be assigned.
  // 2. Then cost order, cheapest labor first (byCostOrder in scoring.ts, shared
  //    with the open-shift list): agency always last, then no overtime before
  //    overtime, then the score.
  // The eligible-vs-ineligible partition is kept: the rule applies inside the
  // eligible group and, separately, inside the ineligible group (nobody there
  // can be assigned, so step 1 is applied to the eligible group only).
  const key = (c: ReplacementCandidate) => ({
    agency: c.source === "agency",
    overtime: c.wouldBeOvertime,
    score: c.score,
  });
  const inCostOrder = (a: ReplacementCandidate, b: ReplacementCandidate) =>
    byCostOrder(key(a), key(b));
  const assignableFirst = (a: ReplacementCandidate, b: ReplacementCandidate) =>
    a.isAvailable !== b.isAvailable
      ? a.isAvailable
        ? -1
        : 1
      : inCostOrder(a, b);

  const eligible = candidates
    .filter((c) => c.isEligible)
    .sort(assignableFirst)
    .slice(0, MAX_ELIGIBLE);

  const ineligible = candidates
    .filter((c) => !c.isEligible)
    .sort(inCostOrder)
    .slice(0, MAX_INELIGIBLE);

  return [...eligible, ...ineligible];
}
