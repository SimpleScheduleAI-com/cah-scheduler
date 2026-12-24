/**
 * The generator's rest reasons in a manager's words, for the shift window and a
 * refused save (1.38.0). A nurse between two shifts is short of rest on both
 * sides; that used to read as the same reason twice.
 */
const BEFORE =
  /^insufficient rest \((\d+(?:\.\d+)?)h, need (\d+)h\)(?: after working (.+))?$/;
const AFTER =
  /^next shift starts too soon after this one \((\d+(?:\.\d+)?)h gap, need (\d+)h\)(?:: working (.+))?$/;

const hours = (text: string) => `${Number(text)} h`;

export function plainRestReasons(reasons: string[]): string[] {
  const unnamed = (pattern: RegExp) =>
    reasons.map((r) => r.match(pattern)).find((m) => m && !m[3]) ?? null;
  const before = unnamed(BEFORE);
  const after = unnamed(AFTER);
  const both = before && after;

  return reasons.flatMap((reason) => {
    const b = reason.match(BEFORE);
    const a = reason.match(AFTER);
    if (!b && !a) return [reason];
    const [, gap, need, shift] = (b ?? a)!;
    if (both && !shift)
      return b
        ? [
            `not enough rest: ${hours(before[1])} before this shift and ${hours(after[1])} after it, ${need} h needed`,
          ]
        : [];
    const where = b
      ? shift
        ? `after working ${shift}`
        : "before this shift"
      : shift
        ? `before working ${shift}`
        : "after this shift";
    return [`not enough rest: ${hours(gap)} ${where}, ${need} h needed`];
  });
}
