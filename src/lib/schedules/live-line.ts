/**
 * What the dashboard says of the schedules it shows, in one place (1.41.7): which
 * are live, and what is still to do for the others. Worked out from what each
 * unit shows today (`shownSchedule`), never from what was published once: after
 * "Unpublish" nothing is live. "Live" is published and covering today.
 * Pure, so every state is tested without a page.
 */
import { formatDay } from "@/lib/date/display";
import type { ShownState } from "@/lib/schedules/current";
import { listOf } from "@/lib/text/count";

export interface UnitOnDashboard {
  /** Null: a hospital with one unit, which is not named. */
  unit: string | null;
  schedule: {
    name: string;
    status: string;
    startDate: string;
    endDate: string;
    state: ShownState;
  } | null;
  /** Somebody is on it. */
  staffed: boolean;
}

function whyNotLive({ schedule: s }: UnitOnDashboard): string {
  if (!s) return "there is no schedule yet";
  if (s.state === "ended") return `"${s.name}" ended ${formatDay(s.endDate)}`;
  const is =
    s.status === "published"
      ? "is published and"
      : "is a draft, not published, and";
  return s.state === "next"
    ? `"${s.name}" ${is} starts ${formatDay(s.startDate)}`
    : `"${s.name}" is a draft, not published`;
}

/** "Med-Surg is live. ICU is not live: "ICU Jan" is a draft, not published." */
export function liveLine(units: readonly UnitOnDashboard[]): string {
  const isLive = (u: UnitOnDashboard) => u.schedule?.state === "current";
  const live = units.filter(isLive);
  const names = live.map((u) => u.unit ?? "Your schedule");
  return [
    ...(live.length > 0
      ? [`${listOf(names)} ${live.length === 1 ? "is" : "are"} live.`]
      : []),
    ...units
      .filter((u) => !isLive(u))
      .map(
        (u) => `${u.unit ?? "Your schedule"} is not live: ${whyNotLive(u)}.`,
      ),
  ].join(" ");
}

/**
 * What is left before every unit shown has a published schedule, as one line; null
 * when nothing is. The dashboard says "All Clear" only then: a draft without a
 * gap is on no To do list, and still nobody can see it.
 */
export function nextStepLine(units: readonly UnitOnDashboard[]): string | null {
  const steps = units.flatMap(({ unit, schedule: s, staffed }) => {
    const forUnit = unit ? ` for ${unit}` : "";
    if (!s) return [`create a schedule${forUnit}`];
    if (s.state === "ended") return [`create the next schedule${forUnit}`];
    if (s.status === "published") return [];
    return [`${staffed ? "review" : "generate"} and publish "${s.name}"`];
  });
  return steps.length > 0 ? `Next: ${steps.join("; ")}.` : null;
}
