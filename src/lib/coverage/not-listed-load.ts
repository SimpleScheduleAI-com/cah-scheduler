/**
 * Reads what the Open Shifts page leaves out (`NotListed`). Callouts and requests
 * come from the To do list and places from `countedShifts`, the reader under that
 * list, so the page and To do cannot disagree. Reads only.
 */
import { addDays } from "@/lib/date/week";
import { hospitalToday } from "@/lib/date/hospital-time";
import { loadManagerQueue } from "@/lib/queue/manager-queue";
import { loadAllSchedules } from "@/lib/schedules/current-db";
import { isCurrentCandidate } from "@/lib/schedules/current";
import { countedShifts } from "@/lib/staffing/schedule-work";
import { splitByNow } from "@/lib/staffing/shift-counts";
import type { NotListed } from "./not-listed";

export function loadNotListed(now: Date = new Date()): NotListed {
  const schedules = loadAllSchedules();
  // Yesterday counts: a night shift may still be running.
  const yesterday = addDays(hospitalToday(now), -1);
  const watched = schedules.filter(
    (s) => isCurrentCandidate(s) && s.endDate >= yesterday,
  );
  const counted = countedShifts(
    watched.map((s) => s.id),
    schedules,
    now,
  );

  const callouts = new Set<string>();
  const requests = new Map<string, number>();
  for (const { kind, shiftId } of loadManagerQueue(now).toDo) {
    if (!shiftId) continue;
    if (kind === "callout") callouts.add(shiftId);
    if (kind === "open_shift" || kind === "agency")
      requests.set(shiftId, (requests.get(shiftId) ?? 0) + 1);
  }
  const toCome = splitByNow(counted, now).toCome;
  const isUncovered = (s: (typeof toCome)[number]) =>
    callouts.has(s.id) || s.open > (requests.get(s.id) ?? 0);
  const of = (scheduleId: string) =>
    toCome.filter((s) => s.scheduleId === scheduleId && isUncovered(s)).length;
  const requestedOf = (scheduleId: string) =>
    toCome.filter(
      (s) =>
        s.scheduleId === scheduleId && requests.has(s.id) && !isUncovered(s),
    ).length;

  const published = watched.filter((s) => s.status === "published");
  return {
    publishedShifts: published.reduce((n, s) => n + of(s.id), 0),
    drafts: watched
      .filter((s) => s.status === "draft" && of(s.id) > 0)
      .map((s) => ({
        id: s.id,
        name: s.name,
        shifts: of(s.id),
        requested: requestedOf(s.id),
        empty: !s.hasWork,
      })),
  };
}
