/**
 * Why a nurse above her fair number still works weekends of this schedule
 * (1.37.0), read from the finished schedule: on which of them nobody else could
 * be charge nurse, supervise a Level 2 nurse, or work at all. Before, the card
 * said "no trade was possible" and left the manager guessing. Words only: the
 * schedule is made before this is asked. The option cards and the schedule page
 * both ask it. Pure, no database.
 */
import { isHomeStaff, isRegularStaff } from "./contract";
import { isICUUnit, passesHardRules } from "./eligibility";
import type { SchedulerState } from "./state";
import type { AssignmentDraft, SchedulerContext } from "./types";
import { buildStateFrom } from "./understaffed";
import { weekendsWorkedByStaff } from "./weekend-fair-number";
import { weekendLimitFacts, weekendOf } from "./weekends-worked";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import type {
  HighWeekendNurse,
  WeekendDuty,
  WeekendShareFigures,
} from "@/lib/scenarios/fairness-order";
import { canBeCharge, canSupervise } from "@/lib/staffing/qualifications";

/**
 * True when nobody else who `can` do the duty is on the shift or could be put
 * on it as the schedule stands (hard rules).
 */
export function nobodyElseCould(
  can: (s: StaffInfo) => boolean,
  staffId: string,
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
): boolean {
  const on = new Set(state.getShiftAssignments(shift.id).map((a) => a.staffId));
  return !context.staffList.some(
    (s) =>
      s.id !== staffId &&
      s.isActive &&
      can(s) &&
      (on.has(s.id) || passesHardRules(s, shift, state, context)),
  );
}

/** The share with, for every nurse above her number, what kept her weekends with her. */
export function withWeekendReasons(
  share: WeekendShareFigures,
  rows: readonly AssignmentDraft[],
  context: SchedulerContext,
): WeekendShareFigures {
  if (!share.high?.some((n) => n.here > 0)) return share;
  const state = buildStateFrom([...rows], context);
  const worked = weekendsWorkedByStaff(rows, context);
  const { limit } = weekendLimitFacts(context);

  /** Why this colleague takes no shift of that weekend; null when she could. */
  const keptOff = (
    s: StaffInfo,
    saturday: string,
    shifts: ShiftInfo[],
  ): "leave" | "working" | "limit" | "rules" | null => {
    const theirs = worked.get(s.id);
    if (theirs?.has(saturday)) return "working";
    const away = (d: string) =>
      context.staffLeaves.some(
        (l) =>
          l.staffId === s.id &&
          l.status === "approved" &&
          l.startDate <= d &&
          d <= l.endDate,
      );
    if (shifts.every((x) => away(x.date))) return "leave";
    if ((theirs?.size ?? 0) >= limit) return "limit";
    return shifts.some((x) => passesHardRules(s, x, state, context))
      ? null
      : "rules";
  };

  const dutyOf = ({ staffId }: HighWeekendNurse): WeekendDuty | undefined => {
    const me = context.staffMap.get(staffId);
    if (!me) return undefined;
    const byWeekend = new Map<string, AssignmentDraft[]>();
    for (const r of rows) {
      const w = r.staffId === staffId ? weekendOf(r.date) : null;
      if (w)
        byWeekend.set(w.saturday, [...(byWeekend.get(w.saturday) ?? []), r]);
    }
    const colleagues = context.staffList.filter(
      (s) =>
        s.id !== staffId &&
        s.isActive &&
        s.role === me.role &&
        isRegularStaff(s) &&
        isHomeStaff(s, context) &&
        !s.weekendExempt &&
        !s.preferences?.avoidWeekends,
    );
    const duty = { of: byWeekend.size, charge: 0, supervisor: 0, others: 0 };
    const why = new Set<NonNullable<ReturnType<typeof keptOff>>>();
    for (const [saturday, mine] of byWeekend) {
      const held = mine.flatMap((r) => {
        const shift = context.shiftMap.get(r.shiftId);
        return shift ? [{ shift, charge: r.isChargeNurse }] : [];
      });
      const alone = (can: (s: StaffInfo) => boolean, shift: ShiftInfo) =>
        nobodyElseCould(can, staffId, shift, state, context);
      if (held.some((h) => h.charge && alone(canBeCharge, h.shift)))
        duty.charge++;
      else if (
        canSupervise(me) &&
        held.some(
          ({ shift }) =>
            isICUUnit(shift.unit) &&
            state
              .getShiftAssignments(shift.id)
              .some(
                (a) =>
                  context.staffMap.get(a.staffId)?.icuCompetencyLevel === 2,
              ) &&
            alone((s) => canSupervise(s), shift),
        )
      )
        duty.supervisor++;
      else if (colleagues.length > 0) {
        const kept = colleagues.map((s) =>
          keptOff(
            s,
            saturday,
            held.map((h) => h.shift),
          ),
        );
        if (kept.some((k) => k === null)) continue;
        duty.others++;
        for (const k of kept) why.add(k!);
      }
    }
    if (duty.charge + duty.supervisor + duty.others === 0) return undefined;
    return {
      ...duty,
      why: (["leave", "working", "limit", "rules"] as const).filter((k) =>
        why.has(k),
      ),
      role: me.role,
    };
  };

  return {
    ...share,
    high: share.high.map((n) => {
      const duty = n.here > 0 ? dutyOf(n) : undefined;
      return duty ? { ...n, duty } : n;
    }),
  };
}
