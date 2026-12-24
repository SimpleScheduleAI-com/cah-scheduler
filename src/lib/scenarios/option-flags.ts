/**
 * The fairness flags the order of the options does not compare (1.38.1): extra
 * hours above contract, and holidays. Counted on an option's stored rows by the
 * very rules behind the schedule page's flags, so the number on the card is the
 * number the page shows once the option is applied.
 */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { rule } from "@/db/schema";
import { buildContext } from "@/lib/engine/rule-engine";
import { getEvaluator } from "@/lib/engine/rules";
import type { AssignmentInfo } from "@/lib/engine/rules/types";

export interface OptionFlags {
  extraHours: number;
  holidays: number;
}

const COUNTED: Record<string, keyof OptionFlags> = {
  "extra-hours": "extraHours",
  "holiday-fairness": "holidays",
};
/** The rules that raise them; one switched off on the Rules page counts none. */
const EVALUATORS = ["overtime-v2", "holiday-fairness"];

/** Reads the schedule once; the function counts any stored rows of it. */
export function optionFlagsOf(
  scheduleId: string,
): (rows: readonly { shiftId: string; staffId: string }[]) => OptionFlags {
  const context = buildContext(scheduleId);
  const rules = db
    .select()
    .from(rule)
    .where(eq(rule.isActive, true))
    .all()
    .flatMap((r) => {
      const params = (r.parameters ?? {}) as Record<string, unknown>;
      const id = params.evaluator as string;
      const evaluator = EVALUATORS.includes(id) ? getEvaluator(id) : undefined;
      return evaluator ? [{ evaluator, params }] : [];
    });
  return (rows) => {
    const assignments = rows.flatMap((a): AssignmentInfo[] => {
      const s = context.shiftMap.get(a.shiftId);
      if (!s) return [];
      return [
        {
          id: `${a.shiftId} ${a.staffId}`,
          shiftId: a.shiftId,
          staffId: a.staffId,
          isChargeNurse: false,
          isOvertime: false,
          isFloat: false,
          floatFromUnit: null,
          date: s.date,
          shiftType: s.shiftType,
          startTime: s.startTime,
          endTime: s.endTime,
          durationHours: s.durationHours,
          unit: s.unit,
        },
      ];
    });
    const counts: OptionFlags = { extraHours: 0, holidays: 0 };
    for (const { evaluator, params } of rules)
      for (const v of evaluator.evaluate({
        ...context,
        assignments,
        ruleParameters: params,
      })) {
        const which = COUNTED[v.ruleId];
        if (which) counts[which]++;
      }
    return counts;
  };
}
