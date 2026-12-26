/**
 * The fairness of a schedule as it stands now, by the functions behind the
 * option cards: weekends in it and over six months, holidays over twelve, the
 * weekend limit and weekends in a row counted across schedules. The schedule
 * page and the leader summary both read it here (1.37.0), so they say the same.
 */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { assignment } from "@/db/schema";
import { buildSchedulerContext } from "@/lib/engine/scheduler";
import {
  holidayNumbers,
  holidayShareFigures,
} from "@/lib/engine/scheduler/holiday-share";
import type { SchedulerContext } from "@/lib/engine/scheduler/types";
import { weekendShareFigures } from "@/lib/engine/scheduler/weekend-fair-number";
import { withWeekendReasons } from "@/lib/engine/scheduler/weekend-reasons";
import { shownFigureOptions } from "@/lib/engine/scheduler/weekends-worked";
import { workingDrafts } from "@/lib/staffing/hours-against-contract";
import {
  fairnessFigures,
  staffNamedInShare,
  type FairnessFigures,
  type HistoryRead,
  type HolidayShareFigures,
  type WeekendShareFigures,
} from "./fairness-order";
import { perDiemWeekends, type PerDiemWeekends } from "./per-diem-weekends";
import {
  perDiemWeekendsOf,
  runsIntoNextOf,
  type RunsIntoNext,
} from "./runs-into-next";

export interface ScheduleFairness {
  weekendShare: WeekendShareFigures | null;
  /** Null without an earlier schedule that held a holiday, as on the cards. */
  holidayShare: HolidayShareFigures | null;
  /** This schedule's own holidays per regular nurse in the share; null when none falls in it. */
  holidaysHere: { fewest: number; most: number } | null;
  weekendRuns: NonNullable<FairnessFigures["weekendRuns"]>;
  /** The runs that go on into the next schedule, when it exists and any is over the limit. */
  runsIntoNext: RunsIntoNext | null;
  weekendLimit: NonNullable<FairnessFigures["weekendLimit"]>;
  /** Per-diem nurses with more weekends than a regular nurse may work, looking back only (1.41.2). */
  perDiemWeekends: PerDiemWeekends[];
  /** The same, the schedules that follow counted too, as on the cards (1.41.3). */
  perDiemWeekendsAhead: PerDiemWeekends[];
  /** Unmet preferences as the cards and the fairness order count them. */
  unmetPreferences: number;
  mostUnmetPreferences: FairnessFigures["mostUnmetPreferences"];
  /** Everyone the figures name. */
  names: Record<string, string>;
}

/** The figures (null while nobody works in the schedule), and what they were read from. */
export function scheduleFairness(scheduleId: string): {
  context: SchedulerContext;
  history: HistoryRead | undefined;
  fairness: ScheduleFairness | null;
} {
  const context = buildSchedulerContext(scheduleId);
  const options = shownFigureOptions(context);
  const rows = workingDrafts(
    context,
    db
      .select()
      .from(assignment)
      .where(eq(assignment.scheduleId, scheduleId))
      .all(),
  );
  const { history } = options;
  if (rows.length === 0) return { context, history, fairness: null };

  const figures = fairnessFigures(rows, context.staffMap, options);
  const weekendRuns = figures.weekendRuns!;
  const weekendLimit = figures.weekendLimit!;
  const share = weekendShareFigures(rows, context);
  const weekendShare = share && withWeekendReasons(share, rows, context);
  const holidayShare = holidayShareFigures(rows, context);
  const here = [...holidayNumbers(rows, context).values()]
    .filter((n) => n.fairNumber !== null)
    .map((n) => n.here);
  const names = Object.fromEntries(
    [
      ...staffNamedInShare(weekendShare, holidayShare),
      ...weekendRuns.longest.staffIds,
      ...weekendRuns.over,
      ...weekendLimit.over,
      ...figures.mostUnmetPreferences.staffIds,
    ].flatMap((id) => {
      const s = context.staffMap.get(id);
      return s ? [[id, `${s.firstName} ${s.lastName}`]] : [];
    }),
  );
  return {
    context,
    history,
    fairness: {
      weekendShare,
      holidayShare,
      holidaysHere:
        context.publicHolidays.length > 0 && here.length > 0
          ? { fewest: Math.min(...here), most: Math.max(...here) }
          : null,
      weekendRuns,
      runsIntoNext: runsIntoNextOf(scheduleId, context)(rows),
      weekendLimit,
      perDiemWeekends: perDiemWeekends(rows, context),
      perDiemWeekendsAhead: perDiemWeekendsOf(scheduleId, context)(rows),
      unmetPreferences: figures.unmetPreferences,
      mostUnmetPreferences: figures.mostUnmetPreferences,
      names,
    },
  };
}
