/**
 * The fair-hours bounds 1 to 6 of the demo sample, as one function shared by
 * fair-hours.test.ts and two-units.test.ts: `unitBounds(run, mix)` returns the
 * unit's real scheduler context, targets (already reduced by what each nurse
 * holds in other units' schedules) and `checkBounds`, which asserts bounds 1 to
 * 6 on any list of assignments of that unit's schedule, and `belowTarget`,
 * the regular nurses under their period target on such a list (used by
 * two-cards-bounds.test.ts). The engine modules are
 * imported inside the function, after the harness's resetModules, so they share
 * its scratch database.
 */
import { expect } from "vitest";
import { isWeekend } from "@/lib/date/week";
import type { Generated } from "./sample-harness";

export const ROLES = ["RN", "LPN", "CNA"] as const;

/** Spread allowed among regular nurses of one role: two 12-hour shifts. */
export const MAX_SPREAD_HOURS = 24;

/** Each unit's Normal Census mix, by shift type (bound 1). */
export const MED_SURG_MIX = {
  day: "2 RN + 1 LVN + 2 CNA",
  night: "2 RN + 1 LVN + 1 CNA",
};
export const ICU_MIX = {
  day: "2 RN + 0 LVN + 0 CNA",
  night: "2 RN + 0 LVN + 0 CNA",
};

/** An assignment as the checks and the stored variants carry it. */
export type Placed = {
  shiftId: string;
  staffId: string;
  isChargeNurse: boolean;
  isOvertime: boolean;
};

export async function unitBounds(
  run: Generated,
  mix: { day: string; night: string },
) {
  const sched = await import("@/lib/engine/scheduler");
  const { choiceInputs } = await import("@/lib/engine/scheduler/choice");
  const { isHomeStaff, isRegularStaff, periodHours } =
    await import("@/lib/engine/scheduler/contract");
  const { buildShares, canMoveShift } =
    await import("@/lib/engine/scheduler/levelling");
  const { buildStateFrom } =
    await import("@/lib/engine/scheduler/understaffed");
  const { makeDraft } = await import("@/lib/engine/scheduler/repair");
  const { SchedulerState } = await import("@/lib/engine/scheduler/state");

  const ctx = sched.buildSchedulerContext(run.scheduleId);
  const inputs = choiceInputs(ctx);
  const { targets, period } = inputs;
  const nameOf = (staffId: string) => {
    const s = ctx.staffMap.get(staffId);
    return `${s?.firstName} ${s?.lastName}`;
  };

  // The unit's own regular nurses: the ones that have a target.
  const regular = ctx.staffList.filter(
    (s) =>
      isRegularStaff(s) && isHomeStaff(s, ctx) && (targets.get(s.id) ?? 0) > 0,
  );

  /**
   * Bounds 1 (the grid's mix, agency, overtime), 2, 3, 4, 5 and 6 on one
   * list of assignments, so the schedule written and every offered variant
   * meet the same checks. `who` labels the messages (one ending in "written"
   * gets the shift described in full). (The hard violations of bound 1 need
   * a schedule in the database: checked for the schedule as generated, and
   * for each variant after it is applied, below.)
   */
  const checkBounds = (who: string, list: Placed[]) => {
    // The list as drafts (overtime flags as stored).
    const scratch = new SchedulerState();
    const drafts = list.map((a) => ({
      ...makeDraft(
        a.staffId,
        ctx.shiftMap.get(a.shiftId)!,
        a.isChargeNurse,
        scratch,
        ctx,
      ),
      isOvertime: a.isOvertime,
    }));
    const state = buildStateFrom(drafts, ctx.priorAssignments);
    const shares = buildShares(drafts, ctx, targets, state);
    const hoursOf = (staffId: string) => periodHours(staffId, state, period);

    // ── Bound 1: the grid's mix, no agency, no overtime ──
    const mixOf = (shiftId: string) => {
      const roles = list
        .filter((a) => a.shiftId === shiftId)
        .map((a) => ctx.staffMap.get(a.staffId)?.role ?? "");
      const n = (r: string) => roles.filter((x) => x === r).length;
      return `${n("RN")} RN + ${n("LPN")} LVN + ${n("CNA")} CNA`;
    };
    const offMix = run.shiftIds.filter(
      (id) =>
        mixOf(id) !==
        (run.ctx.shiftMap.get(id)?.shiftType === "night" ? mix.night : mix.day),
    );
    expect
      .soft(
        offMix.map(
          (id) =>
            `${who.endsWith("written") ? run.describeShift(id) : id} => ${mixOf(id)}`,
        ),
        `${who}, bound 1: shifts off the grid's mix`,
      )
      .toEqual([]);
    const agency = list.filter(
      (a) => ctx.staffMap.get(a.staffId)?.employmentType === "agency",
    );
    expect.soft(agency.length, `${who}, bound 1: agency assignments`).toBe(0);
    const overtime = list.filter((a) => a.isOvertime);
    expect
      .soft(
        overtime.map(
          (a) => `${nameOf(a.staffId)} ${ctx.shiftMap.get(a.shiftId)?.date}`,
        ),
        `${who}, bound 1: overtime assignments`,
      )
      .toEqual([]);

    // ── Bound 2: nobody above her period target ──
    expect
      .soft(
        regular
          .filter((s) => hoursOf(s.id) > (targets.get(s.id) ?? 0))
          .map(
            (s) =>
              `${nameOf(s.id)} ${hoursOf(s.id)} h > target ${targets.get(s.id)} h`,
          ),
        `${who}, bound 2: regular nurses above target`,
      )
      .toEqual([]);

    // ── Bound 3: within a role, hours minus share differ by at most 24 h ──
    const spreadLines: string[] = [];
    const ratioLine: string[] = [];
    const hoursLine: string[] = [];
    for (const role of ROLES) {
      const people = regular.filter((s) => s.role === role);
      if (people.length === 0) continue;
      const dist = people.map((s) => hoursOf(s.id) - (shares.get(s.id) ?? 0));
      const spread = Math.max(...dist) - Math.min(...dist);
      spreadLines.push(`${role} ${spread.toFixed(1)}`);
      expect
        .soft(
          spread,
          `${who}, bound 3: ${role} hours minus share, ${people
            .map(
              (s) =>
                `${nameOf(s.id)} ${hoursOf(s.id)}/${(shares.get(s.id) ?? 0).toFixed(1)}`,
            )
            .join(", ")}`,
        )
        .toBeLessThanOrEqual(MAX_SPREAD_HOURS);
      const hrs = people.map((s) => hoursOf(s.id));
      const ratios = people.map(
        (s) => hoursOf(s.id) / (targets.get(s.id) ?? 1),
      );
      hoursLine.push(`${role} ${Math.min(...hrs)}-${Math.max(...hrs)} h`);
      ratioLine.push(
        `${role} ${Math.min(...ratios).toFixed(2)}-${Math.max(...ratios).toFixed(2)}`,
      );
    }

    // ── Bound 4: no per-diem shift a short regular nurse could take ──
    const perDiemShifts = drafts.filter(
      (d) => ctx.staffMap.get(d.staffId)?.employmentType === "per_diem",
    );
    const takeable: string[] = [];
    for (const a of perDiemShifts) {
      const giver = ctx.staffMap.get(a.staffId)!;
      for (const r of regular) {
        if (r.role !== giver.role) continue;
        const below = (shares.get(r.id) ?? 0) - hoursOf(r.id);
        if (below <= period.shiftHours) continue;
        if (canMoveShift(a, r, state, ctx, inputs))
          takeable.push(
            `${nameOf(a.staffId)} ${a.date} ${a.shiftType} could go to ${nameOf(r.id)} (${below.toFixed(1)} h under share)`,
          );
      }
    }
    expect
      .soft(
        takeable,
        `${who}, bound 4: per-diem shifts a regular nurse could take`,
      )
      .toEqual([]);

    // ── Bound 5: shift-type preference ──
    let against = 0;
    const perNurse = new Map<string, { total: number; other: number }>();
    for (const d of drafts) {
      const preferred = ctx.staffMap.get(d.staffId)?.preferences
        ?.preferredShift;
      if (preferred !== "day" && preferred !== "night") continue;
      const row = perNurse.get(d.staffId) ?? { total: 0, other: 0 };
      row.total++;
      if (preferred !== d.shiftType) {
        row.other++;
        against++;
      }
      perNurse.set(d.staffId, row);
    }
    const mismatchPct = (100 * against) / Math.max(1, drafts.length);
    expect
      .soft(
        [...perNurse]
          .filter(([, r]) => r.other / r.total > 0.25)
          .map(
            ([id, r]) =>
              `${nameOf(id)}: ${r.other} of ${r.total} on the other shift type`,
          ),
        `${who}, bound 5: nurses with more than 25% of shifts against preference`,
      )
      .toEqual([]);
    expect
      .soft(mismatchPct, `${who}, bound 5: assignments against preference (%)`)
      .toBeLessThan(10);

    // ── Bound 6: no weekend-exempt nurse on a weekend ──
    expect
      .soft(
        drafts
          .filter(
            (d) =>
              ctx.staffMap.get(d.staffId)?.weekendExempt && isWeekend(d.date),
          )
          .map((d) => `${nameOf(d.staffId)} ${d.date}`),
        `${who}, bound 6: weekend-exempt nurses on a weekend shift`,
      )
      .toEqual([]);

    return {
      drafts,
      overtime,
      agency,
      hoursLine,
      ratioLine,
      spreadLines,
      mismatchPct,
    };
  };

  /**
   * The unit's regular nurses whose period hours on `list` are under their
   * period target ("below contract"), by name, sorted: what the Cost row may
   * not add to the Fairness row's.
   */
  const belowTarget = (list: Placed[]): string[] => {
    const scratch = new SchedulerState();
    const drafts = list.map((a) => ({
      ...makeDraft(
        a.staffId,
        ctx.shiftMap.get(a.shiftId)!,
        a.isChargeNurse,
        scratch,
        ctx,
      ),
      isOvertime: a.isOvertime,
    }));
    const state = buildStateFrom(drafts, ctx.priorAssignments);
    return regular
      .filter(
        (s) => periodHours(s.id, state, period) < (targets.get(s.id) ?? 0),
      )
      .map((s) => nameOf(s.id))
      .sort();
  };

  return {
    ctx,
    inputs,
    targets,
    period,
    regular,
    nameOf,
    checkBounds,
    belowTarget,
  };
}
