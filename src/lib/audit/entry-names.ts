/** Change log entries as the pages show them: `entryWords` with the names looked up. */
import { db } from "@/db";
import { shift, shiftDefinition, staff } from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { entryWords, recordIdsIn } from "@/lib/audit/words";
import { formatDateAs } from "@/lib/date/display";

export function inPlainWords<
  T extends { description: string; justification: string | null },
>(entries: T[]): T[] {
  const ids = [
    ...new Set(
      entries.flatMap((e) => [
        ...recordIdsIn(e.description),
        ...recordIdsIn(e.justification ?? ""),
      ]),
    ),
  ];
  const names = new Map<string, string>();
  // In parts: SQLite takes a limited number of values in one question.
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    for (const s of db
      .select({
        id: shift.id,
        date: shift.date,
        name: shiftDefinition.name,
        unit: shiftDefinition.unit,
      })
      .from(shift)
      .innerJoin(
        shiftDefinition,
        eq(shift.shiftDefinitionId, shiftDefinition.id),
      )
      .where(inArray(shift.id, part))
      .all())
      names.set(
        s.id,
        `${s.name}, ${s.unit} on ${formatDateAs(s.date, "EEE, MMM d, yyyy")}`,
      );
    for (const p of db
      .select({
        id: staff.id,
        firstName: staff.firstName,
        lastName: staff.lastName,
      })
      .from(staff)
      .where(inArray(staff.id, part))
      .all())
      names.set(p.id, `${p.firstName} ${p.lastName}`);
  }
  const words = (text: string) => entryWords(text, (id) => names.get(id));
  return entries.map((e) => ({
    ...e,
    description: words(e.description),
    justification: e.justification && words(e.justification),
  }));
}
