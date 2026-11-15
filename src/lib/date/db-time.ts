/**
 * Stored timestamps. SQLite's CURRENT_TIMESTAMP default writes UTC text without
 * a zone ("YYYY-MM-DD HH:MM:SS"); `new Date()` reads that as LOCAL time, so a
 * page shows it hours off. Other columns hold ISO strings with a "Z" and are
 * already right. `parseDbTime` is the one place a stored timestamp becomes a
 * Date for display or for comparing with "now".
 */

const ZONELESS_UTC = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/;

export function parseDbTime(value: string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const text = value.trim();
  if (text === "") return null;
  const iso = ZONELESS_UTC.test(text) ? `${text.replace(" ", "T")}Z` : text;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}
