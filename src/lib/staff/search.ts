/** Lower case, no accents, no apostrophes (straight or curly). */
function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/['’‘`]/g, "")
    .toLowerCase();
}

function words(text: string): string[] {
  return plain(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * The people whose name matches what was typed. Every typed word must appear in
 * the name, in any order. People for whom each typed word starts a word of the
 * name come first; within each group the incoming order is kept. Nothing typed
 * returns everyone.
 */
export function searchStaff<T extends { name: string }>(
  people: readonly T[],
  query: string,
): T[] {
  const typed = words(query);
  if (typed.length === 0) return [...people];

  const starts: T[] = [];
  const contains: T[] = [];
  for (const person of people) {
    const nameWords = words(person.name);
    if (typed.every((t) => nameWords.some((w) => w.startsWith(t)))) {
      starts.push(person);
    } else if (typed.every((t) => nameWords.some((w) => w.includes(t)))) {
      contains.push(person);
    }
  }
  return [...starts, ...contains];
}

/**
 * The row Enter would choose when the list is first shown or the text changes
 * (-1 = none). Before anything is typed that is only the current choice, or the
 * only row, so Enter never picks a person nobody pointed at.
 */
export function initialActiveIndex(
  count: number,
  query: string,
  selectedIndex: number,
): number {
  if (count === 0) return -1;
  if (count === 1 || query.trim() !== "") return 0;
  return selectedIndex;
}
