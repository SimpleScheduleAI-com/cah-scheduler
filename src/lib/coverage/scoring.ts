import { db } from "@/db";
import { callout, openShift } from "@/db/schema";
import { and, eq, gte, isNotNull } from "drizzle-orm";
import { roleLabel } from "@/lib/staffing/labels";

/**
 * Shared "best pick" scoring adjustments — one brain for both rankers.
 *
 * The callout escalation list (src/lib/callout/escalation.ts) and the
 * open-shift recommendations (src/lib/coverage/find-candidates.ts) grew as
 * parallel implementations and drifted (the PRN-availability gap was found
 * exactly there, 2026-08-15). Everything ADDED to candidate scoring from now
 * on lives here so the two surfaces cannot disagree about what "better"
 * means.
 *
 * Design rule carried over from both rankers: penalties are explainable and
 * every applied penalty emits a human-readable note — the DON must always be
 * able to see WHY someone ranked down. No black boxes.
 *
 * Weights are FIRST-PASS values (founder-approved direction, 2026-08-15) and
 * deliberately sized as tie-breakers within a competency level (10 pts/level)
 * rather than safety overrides: fatigue and fairness reorder comparable
 * nurses; they never promote an under-qualified one.
 *
 * Cost note: hourly rates exist now (Stage 3 of
 * docs/superpowers/ROADMAP-2026-11.md; docs/DECISIONS.md): a candidate row shows
 * what the shift would cost with her, in dollars, from the one cost rule
 * (src/lib/cost/labor-cost.ts). The candidate SCORE does not use rates: the
 * dollars are shown beside the score, never mixed into it. "Cheaper" in the
 * score therefore still means fewer projected overtime hours; the escalation
 * order (float → PRN → OT → agency) and the straight-time-first sort remain
 * the primary cost structure.
 */

export const SOURCE_BONUS: Record<string, number> = {
  float: 30,
  per_diem: 20,
  overtime: 10,
  agency: 0,
};

/** What the ordering rule reads from a candidate, in either list. */
export interface CostOrderKey {
  agency: boolean;
  overtime: boolean;
  score: number;
  /** Nurses' supervision she would not restore (place-check.ts `leftAlone`). */
  leftAlone?: number;
}

/**
 * The one ordering rule for both candidate lists (callout and open shift):
 * cheapest labor first.
 *
 * 1. Agency is always last. It costs two to three times base pay, more than
 *    overtime (1.5 times), so an agency nurse never ranks above a staff nurse,
 *    even one who would go into overtime.
 * 2. Among the rest, a candidate with no overtime ranks above one who would
 *    go into overtime.
 * 3. Inside one group the score decides, higher first.
 * 4. At the same score, a candidate who restores the supervision the shift lost
 *    comes first.
 *
 * The callout list used its own comparator until 1.22.0, which had rule 2
 * and 3 only, so an agency nurse with no hours this week was listed above
 * every staff nurse on overtime (docs/KNOWN-TRAPS.md).
 */
export function byCostOrder(a: CostOrderKey, b: CostOrderKey): number {
  if (a.agency !== b.agency) return a.agency ? 1 : -1;
  if (a.overtime !== b.overtime) return a.overtime ? 1 : -1;
  if (a.score !== b.score) return b.score - a.score;
  return (a.leftAlone ?? 0) - (b.leftAlone ?? 0);
}

/**
 * Tie-breaker for "same license first": when the place left open belongs to a
 * role, a candidate of that same role gets this bonus. Six points is below one
 * competency level (10) and below the float-over-per-diem gap (10), so it
 * reorders comparable candidates and never lifts a per-diem above a float.
 */
export const SAME_LICENSE_BONUS = 6;

/**
 * Same-license bonus and reason for one candidate against the role of the
 * place left open (the called-out / on-leave nurse's stored role). With no
 * role to compare (a plain unfilled shift) there is no bonus and no reason.
 * A higher license gets no bonus, only a neutral reason. The reason lines are
 * given only when the open role is not RN: an RN place can only be filled by
 * an RN, so the line would sit on every card and say nothing. The bonus
 * itself does not depend on that.
 */
export function sameLicenseAdjustment(
  candidateRole: string,
  openRole: string | undefined,
): { bonus: number; reason?: string } {
  if (!openRole) return { bonus: 0 };
  const showReason = openRole !== "RN";
  if (candidateRole === openRole) {
    return {
      bonus: SAME_LICENSE_BONUS,
      reason: showReason
        ? "Same license as the nurse being replaced"
        : undefined,
    };
  }
  const article = openRole === "CNA" ? "a" : "an";
  return {
    bonus: 0,
    reason: showReason
      ? `${roleLabel(candidateRole)} covering ${article} ${roleLabel(openRole)} place`
      : undefined,
  };
}

/** How far back a covered callout / filled open shift counts as "recent". */
export const FAIRNESS_WINDOW_DAYS = 14;

export interface AdjustmentInput {
  /** Hours of rest before this shift, when known (undefined = 24h+). */
  restHoursBefore?: number;
  /** Consecutive working days ending the day before this shift. */
  consecutiveDaysBeforeShift: number;
  /** Distinct weekends already worked in the current schedule period. */
  weekendsThisPeriod: number;
  /** True when the shift being covered falls on a Saturday or Sunday. */
  shiftIsWeekend: boolean;
  /** Coverage pickups (callouts covered + open shifts filled) in the window. */
  recentPickups: number;
  /** An agency nurse: covering is the job, so recent pickups do not count. */
  agency?: boolean;
  /** Current scheduled hours this week. */
  hoursThisWeek: number;
  /** Duration of the shift being covered. */
  durationHours: number;
}

export interface Adjustment {
  delta: number;
  /** Cautions: every ranker stores these in `cautions`, never in `reasons`. */
  notes: string[];
}

/**
 * Fatigue + fairness + OT-cost adjustment, applied on top of the base score.
 *
 * - Short turnaround (10–12h rest): legal but rough — rank down, don't hide.
 * - Consecutive days: from day 4 onward each day costs more; a nurse on a
 *   long run stops being the "best" pick even at equal competency.
 * - Weekend load: 3rd+ weekend this period ranks down (mirrors the
 *   generator's weekend-fairness rule), and only when the shift being covered
 *   is itself on a weekend.
 * - Recent pickups: whoever covered for the unit most recently yields the
 *   top spot — spreads the asks instead of burning out the reliable one.
 *   The hospital's own staff only.
 * - OT hours: WITHIN the overtime tier (both rankers already sort
 *   straight-time first), fewer projected OT hours ranks higher — 4h of OT
 *   is cheaper than 12h.
 */
export function bestPickAdjustment(input: AdjustmentInput): Adjustment {
  let delta = 0;
  const notes: string[] = [];

  if (input.restHoursBefore !== undefined && input.restHoursBefore < 12) {
    delta -= 8;
    notes.push(
      `Short turnaround: ${Math.round(input.restHoursBefore)}h rest before this shift`,
    );
  }

  const daysBeyond = Math.max(0, input.consecutiveDaysBeforeShift - 3);
  if (daysBeyond > 0) {
    const penalty = Math.min(daysBeyond * 5, 15);
    delta -= penalty;
    notes.push(
      `${input.consecutiveDaysBeforeShift} consecutive days already; this would be day ${input.consecutiveDaysBeforeShift + 1}`,
    );
  }

  const weekendsBeyond = Math.max(0, input.weekendsThisPeriod - 2);
  if (input.shiftIsWeekend && weekendsBeyond > 0) {
    const penalty = Math.min(weekendsBeyond * 3, 6);
    delta -= penalty;
    notes.push(
      `Already scheduled on ${input.weekendsThisPeriod} weekends this period; this would add another`,
    );
  }

  if (input.recentPickups > 0 && !input.agency) {
    const penalty = Math.min(input.recentPickups * 6, 12);
    delta -= penalty;
    notes.push(
      `Covered ${input.recentPickups} extra shift${input.recentPickups > 1 ? "s" : ""} in the last ${FAIRNESS_WINDOW_DAYS} days; rotating the ask`,
    );
  }

  // No note for the OT-hours penalty: both surfaces already present overtime
  // as a con/badge in their UI (a design contract pinned by the escalation
  // tests — "OT is a con, not a reason"). The penalty only ORDERS candidates
  // within the OT tier: 4h of overtime outranks 12h.
  const otHours = Math.max(0, input.hoursThisWeek + input.durationHours - 40);
  if (otHours > 0) {
    delta -= Math.min(otHours, 12);
  }

  return { delta, notes };
}

/**
 * Coverage pickups by this nurse in the fairness window: callouts they
 * covered (replacementStaffId, resolved) plus open shifts they filled.
 * Window is relative to NOW — this feeds a live ops ranking, not a
 * historical report.
 */
export function countRecentPickups(staffId: string): number {
  const since = new Date(
    Date.now() - FAIRNESS_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const coveredCallouts = db
    .select({ id: callout.id })
    .from(callout)
    .where(
      and(
        eq(callout.replacementStaffId, staffId),
        isNotNull(callout.resolvedAt),
        gte(callout.resolvedAt, since),
      ),
    )
    .all().length;

  const filledOpenShifts = db
    .select({ id: openShift.id })
    .from(openShift)
    .where(
      and(
        eq(openShift.filledByStaffId, staffId),
        isNotNull(openShift.filledAt),
        gte(openShift.filledAt, since),
      ),
    )
    .all().length;

  return coveredCallouts + filledOpenShifts;
}
