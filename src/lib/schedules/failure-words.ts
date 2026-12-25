/**
 * What a failed generation says of the draft that was there. A single unit's
 * run replaces it only when the new one is saved, so "Nothing was changed". A
 * run for all units clears every unit's draft first (`clearDrafts`): the text of
 * a unit that then fails says that instead (1.40.1).
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { exceptionLog } from "@/db/schema";

export const DRAFT_WAS_CLEARED =
  "Its earlier draft was cleared when this run started.";

const NOTHING_CHANGED = " Nothing was changed.";
const AGAIN = " Generate again.";

/** `text`, as it is true for a job whose schedule was, or was not, cleared for it. */
export function wordsFor(text: string, cleared: boolean): string {
  if (!cleared) return text;
  const said = text.replace(NOTHING_CHANGED, "");
  return said.endsWith(AGAIN)
    ? `${said.slice(0, -AGAIN.length)} ${DRAFT_WAS_CLEARED} Generate it again.`
    : `${said} ${DRAFT_WAS_CLEARED}`;
}

/**
 * The same, from the change log: `clearDrafts` writes there which job a draft
 * was cleared for, so it is still known after the server has stopped.
 */
export function failureWords(jobId: string, text: string): string {
  const cleared = db
    .select({ id: exceptionLog.id })
    .from(exceptionLog)
    .where(
      and(
        eq(exceptionLog.entityType, "schedule"),
        eq(exceptionLog.action, "updated"),
        sql`json_extract(${exceptionLog.newState}, '$.clearedForJob') = ${jobId}`,
      ),
    )
    .get();
  return wordsFor(text, cleared !== undefined);
}
