/** "1 day", "2 days": a count with its word. */
export function countOf(
  n: number,
  one: string,
  many: string = `${one}s`,
): string {
  return `${n} ${n === 1 ? one : many}`;
}
