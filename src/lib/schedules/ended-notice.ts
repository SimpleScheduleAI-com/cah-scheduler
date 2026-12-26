/**
 * The dashboard's notices about a unit's schedule running out: "ends in 3 days"
 * with nothing after it, and "has ended" with nothing published for today. When
 * the unit already has a draft whose dates cover today, what is missing is
 * publishing it, so the notice says that; when a schedule follows later, it
 * names it. Pure, so the wording is tested without a page.
 */
import {
  isCurrentCandidate,
  type CurrentCandidate,
  type ShownSchedule,
} from "@/lib/schedules/current";
import { addDays } from "@/lib/date/week";
import { countOf } from "@/lib/text/count";
import { formatDateAs, formatDateOnly } from "@/lib/date/display";

export interface EndedNoticeJson {
  endDate: string;
  daysAgo: number;
  /** Named when several units exist; absent for a one-unit hospital. */
  unit?: string;
  /** Present only when a draft of the unit covers today. */
  scheduleName?: string;
  draft?: { id: string; name: string };
  /** Present only when a schedule of the unit starts later. */
  next?: { id: string; name: string; startDate: string; published: boolean };
}

export function endedNoticeText(notice: EndedNoticeJson): string {
  const { unit, scheduleName, draft, next } = notice;
  if (draft && scheduleName) {
    return `${unit ? `${unit}: ` : ""}"${scheduleName}" has ended. Publish "${draft.name}" to put the current period in front of your nurses.`;
  }
  const nothing = `${unit ? `${unit}: no` : "No"} schedule covers today`;
  if (next)
    return `${nothing}. Next: "${next.name}" starts ${formatDateAs(next.startDate, "EEE, MMM d")}${next.published ? "" : ", not published yet"}.`;
  return `${nothing} — the last one ended ${formatDateOnly(notice.endDate, true)}. Create and publish the next period`;
}

function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

export interface EndingSoonJson {
  daysUntilEnd: number;
  unit?: string;
  /** It covers today and is not published. */
  draft?: true;
}

export function endingSoonText({
  daysUntilEnd,
  unit,
  draft,
}: EndingSoonJson): string {
  const what = draft ? "draft for today" : "current schedule";
  const named = unit
    ? `${unit}: ${what}`
    : what[0].toUpperCase() + what.slice(1);
  return `${named} ends in ${countOf(daysUntilEnd, "day")} — ${draft ? "publish it, and create" : "create"} the next period`;
}

export interface ScheduleAlerts {
  scheduleEndingSoon: EndingSoonJson | null;
  scheduleEnded: EndedNoticeJson | null;
}

/**
 * The notices of one unit (`unitName` null: a hospital with one unit).
 * `shown` is what `shownSchedule` gave for it, `today` the hospital's date.
 */
export function scheduleAlerts<T extends CurrentCandidate & { name: string }>(
  unitName: string | null,
  shown: ShownSchedule<T> | null,
  schedules: readonly T[],
  today: string,
): ScheduleAlerts {
  const none = { scheduleEndingSoon: null, scheduleEnded: null };
  if (!shown) return none;
  const { schedule, state } = shown;
  const named = unitName ? { unit: unitName } : {};
  const own = schedules.filter(
    (s) => isCurrentCandidate(s) && (unitName === null || s.unit === unitName),
  );

  const lastEnded =
    state === "ended"
      ? schedule
      : state === "current"
        ? undefined
        : own
            .filter((s) => s.status === "published" && s.endDate < today)
            .sort((a, b) => b.endDate.localeCompare(a.endDate))[0];
  const scheduleEnded: EndedNoticeJson | null = lastEnded
    ? {
        ...named,
        endDate: lastEnded.endDate,
        daysAgo: daysBetween(lastEnded.endDate, today),
        ...(state === "draft"
          ? {
              scheduleName: lastEnded.name,
              draft: { id: schedule.id, name: schedule.name },
            }
          : {}),
        ...(state === "next"
          ? {
              next: {
                id: schedule.id,
                name: schedule.name,
                startDate: schedule.startDate,
                published: schedule.status === "published",
              },
            }
          : {}),
      }
    : null;

  const endsSoon =
    (state === "current" || state === "draft") &&
    schedule.endDate <= addDays(today, 7) &&
    !own.some((s) => s.startDate > schedule.endDate);
  return {
    scheduleEndingSoon: endsSoon
      ? {
          ...named,
          daysUntilEnd: daysBetween(today, schedule.endDate),
          ...(state === "draft" ? { draft: true as const } : {}),
        }
      : null,
    scheduleEnded,
  };
}
