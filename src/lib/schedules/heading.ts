import { hospitalToday } from "@/lib/date/hospital-time";

export interface HeadedSchedule {
  status: string;
  startDate: string;
  endDate: string;
}

/**
 * The small line over a schedule's name (1.38.0): what it is, not "Current
 * schedule" whatever it is. A draft is one until it is published, whenever it
 * starts; a published one is current only while its dates hold today.
 */
export function scheduleHeading(
  s: HeadedSchedule,
  today: string = hospitalToday(),
): string {
  if (s.status === "archived") return "Archived schedule";
  if (s.status !== "published") return "Draft, nurses cannot see it yet";
  if (s.startDate > today) return "Coming schedule";
  return s.endDate < today ? "Past schedule" : "Current schedule";
}

/** The status in words, for paper. */
export function printedStatus(status: string): string {
  if (status === "published") return "Published";
  return status === "archived" ? "Archived" : "Draft, not published";
}
