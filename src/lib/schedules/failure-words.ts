/**
 * What a failed generation says of the draft that was there. A single unit's
 * run replaces it only when the new one is saved, so "Nothing was changed". A
 * run for all units clears every unit's draft first (`clearDrafts`): the text of
 * a unit that then fails says that instead (1.40.1), and that the requests
 * waiting on the draft were closed, when there were any (1.40.2).
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { exceptionLog } from "@/db/schema";

function draftWasCleared(requestsClosed: number): string {
  const cleared = "Its earlier draft was cleared when this run started";
  if (requestsClosed === 0) return `${cleared}.`;
  return requestsClosed === 1
    ? `${cleared}, and the request waiting on it was closed.`
    : `${cleared}, and the ${requestsClosed} requests waiting on it were closed.`;
}

const NOTHING_CHANGED = " Nothing was changed.";
const AGAIN = " Generate again.";

/**
 * `text`, as it is true for a job whose schedule was cleared for it, closing
 * `requestsClosed` requests; null when it was not cleared.
 */
export function wordsFor(text: string, requestsClosed: number | null): string {
  if (requestsClosed === null) return text;
  const cleared = draftWasCleared(requestsClosed);
  const said = text.replace(NOTHING_CHANGED, "");
  return said.endsWith(AGAIN)
    ? `${said.slice(0, -AGAIN.length)} ${cleared} Generate it again.`
    : `${said} ${cleared}`;
}

/**
 * The same, from the change log: `clearDrafts` writes there which job a draft
 * was cleared for, so it is still known after the server has stopped.
 */
export function failureWords(jobId: string, text: string): string {
  const cleared = db
    .select({ newState: exceptionLog.newState })
    .from(exceptionLog)
    .where(
      and(
        eq(exceptionLog.entityType, "schedule"),
        eq(exceptionLog.action, "updated"),
        sql`json_extract(${exceptionLog.newState}, '$.clearedForJob') = ${jobId}`,
      ),
    )
    .get();
  // An entry written by 1.40.1 has no count.
  return wordsFor(
    text,
    cleared ? Number(cleared.newState?.requestsClosed ?? 0) : null,
  );
}
