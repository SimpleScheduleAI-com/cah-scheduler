/**
 * Everything the page counts as a broken rule, one line each, with the day, the
 * shift and the person. The list under the grid, the line above it, the red count
 * and the Publish button all go by these, so their numbers agree. Pure.
 */
import { formatDay } from "@/lib/date/display";
import { formatCounts, type Coverage } from "@/lib/staffing/coverage";
import { flagSentence } from "./flag-names";
import { publishGate, splitWords } from "./publish-gate";

interface BrokenRule {
  ruleId: string;
  /** Empty for a rule about more than one shift. */
  shiftId: string;
  staffId?: string;
  description: string;
}
interface FixShift {
  id: string;
  date: string;
  shiftType: string;
  coverage?: Pick<Coverage, "short" | "shortTotal">;
  assignments: readonly {
    staffId: string;
    staffFirstName: string;
    staffLastName: string;
  }[];
}

export interface FixLine<S> {
  /** The shift to open; null when the rule is not about one. */
  shift: S | null;
  text: string;
}
export interface MustFix<S> {
  /** Must be fixed before the schedule can be published. */
  blocking: FixLine<S>[];
  /** Open staffing gaps: fixed, or published with a reason. */
  gaps: FixLine<S>[];
}

function reasonOf(v: BrokenRule, shift: FixShift | null, name?: string) {
  if (v.ruleId === "min-staff" && (shift?.coverage?.shortTotal ?? 0) > 0)
    return `short ${formatCounts(shift!.coverage!.short)}`;
  if (v.ruleId === "charge-nurse") return "no charge nurse";
  const said = flagSentence(v.description);
  return name && !said.includes(name) ? `${name}, ${said}` : said;
}

export function mustFix<S extends FixShift>(
  hardViolations: readonly BrokenRule[],
  shifts: readonly S[],
): MustFix<S> {
  const byId = new Map(shifts.map((s) => [s.id, s]));
  const names = new Map(
    shifts.flatMap((s) =>
      s.assignments.map(
        (a) => [a.staffId, `${a.staffFirstName} ${a.staffLastName}`] as const,
      ),
    ),
  );
  const lines = (list: BrokenRule[]) =>
    list
      .map((v) => {
        const shift = byId.get(v.shiftId) ?? null;
        const reason = reasonOf(v, shift, names.get(v.staffId ?? ""));
        return {
          shift,
          text: shift
            ? `${formatDay(shift.date)}, ${shift.shiftType.replace("_", " ")}: ${reason}`
            : reason,
          // "day" sorts before "night"; what is about no one shift comes last.
          order: shift ? `${shift.date} ${shift.shiftType}` : "~",
        };
      })
      .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0))
      .map(({ shift, text }) => ({ shift, text }));
  const gate = publishGate([...hardViolations]);
  return { blocking: lines(gate.blocking), gaps: lines(gate.gaps) };
}

/**
 * "1 to fix before publishing, 2 open gaps: Sat, Jan 16, day: short 1 LVN; …" and
 * "and 1 more", apart so that the count stays in sight when the names are cut to
 * one line; null when nothing is. `published`: "3 to fix: …".
 */
export function mustFixSummary(
  { blocking, gaps }: MustFix<unknown>,
  published = false,
): { named: string; more: string | null } | null {
  const all = [...blocking, ...gaps];
  if (all.length === 0) return null;
  const named = all.slice(0, 2).map((l) => l.text);
  const more = all.length - named.length;
  return {
    named: `${published ? `${all.length} to fix` : splitWords(blocking.length, gaps.length)}: ${named.join("; ")}`,
    more: more > 0 ? `and ${more} more` : null,
  };
}
