/**
 * The base seed of a generation run (1.40.0; founder, 2026-12-25: a cheaper
 * schedule must not be offered on one press of Generate and missing on the next).
 * It comes from what is being scheduled, never from the clock or a record id:
 * the unit's name and the schedule's dates. The same data then gives the same
 * schedule and the same cards, also in a fresh database after the same import.
 * Pure: no database, no clock.
 */

/** FNV-1a, 32 bits, over the text's UTF-16 code units; the top bit dropped, as every seed here is 31 bits. */
export function baseSeedFor(schedule: {
  unit: string;
  startDate: string;
  endDate: string;
}): number {
  const text = [
    schedule.unit.trim().toLowerCase(),
    schedule.startDate,
    schedule.endDate,
  ].join("|");
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash & 0x7fffffff;
}
