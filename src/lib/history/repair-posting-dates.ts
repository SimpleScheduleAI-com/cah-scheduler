/**
 * One repair at every server start (1.34.1). Until 1.34.0 a schedule that was
 * withdrawn kept its posting date, so one withdrawn and archived before then
 * looks as if nurses had worked it. The change log knows better: when the last
 * entry that posted or withdrew the schedule is a withdrawal, its posting date
 * is cleared. A schedule with no such entry keeps its date: the app has
 * written an entry with every posting and withdrawal since its first version,
 * so there is nothing that contradicts the date. Running it again changes
 * nothing.
 */
import { and, asc, eq, isNotNull, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { exceptionLog, schedule } from "@/db/schema";

type LogRow = Pick<
  typeof exceptionLog.$inferSelect,
  "action" | "previousState" | "newState"
>;

const statusIn = (state: LogRow["newState"]): unknown =>
  (state as { status?: unknown } | null)?.status;

/**
 * Going back to a draft: "unpublished", or "updated" with both states (every
 * withdrawal before v1.11.0, and an archived schedule made a draft again,
 * 1.34.2).
 */
const isWithdrawal = (r: LogRow) =>
  r.action === "unpublished" ||
  (r.action === "updated" &&
    ["published", "archived"].includes(String(statusIn(r.previousState))) &&
    statusIn(r.newState) === "draft");

/** Clears the posting date of withdrawn schedules; returns how many. */
export function repairPostingDates(): number {
  return db.transaction(
    () => {
      const doubtful = db
        .select({ id: schedule.id })
        .from(schedule)
        .where(
          and(
            isNotNull(schedule.publishedAt),
            ne(schedule.status, "published"),
          ),
        )
        .all();
      let cleared = 0;
      for (const { id } of doubtful) {
        const last = db
          .select()
          .from(exceptionLog)
          .where(
            and(
              eq(exceptionLog.entityType, "schedule"),
              eq(exceptionLog.entityId, id),
            ),
          )
          .orderBy(asc(exceptionLog.createdAt), asc(sql`rowid`))
          .all()
          .filter((r) => r.action === "published" || isWithdrawal(r))
          .pop();
        if (!last || !isWithdrawal(last)) continue;
        db.update(schedule)
          .set({ publishedAt: null })
          .where(eq(schedule.id, id))
          .run();
        cleared++;
      }
      return cleared;
    },
    { behavior: "immediate" },
  );
}
