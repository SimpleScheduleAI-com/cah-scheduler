/** Which year the Holidays page opens on, and its year buttons (1.38.0). */

/**
 * The year of the next holiday still to come. With none on the list, the year
 * of today: that is where the first ones are added.
 */
export function openingYear(dates: string[], today: string): number {
  const next = dates.filter((d) => d >= today).sort()[0];
  return Number((next ?? today).slice(0, 4));
}

/** The years with holidays and the one shown, each once, earliest first; and the one that can be added after them. */
export function yearButtons(
  years: number[],
  shown: number,
): { years: number[]; next: number } {
  const all = [...new Set([...years, shown])].sort((a, b) => a - b);
  return { years: all, next: all[all.length - 1] + 1 };
}
