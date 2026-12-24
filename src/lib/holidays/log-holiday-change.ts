import type { publicHoliday } from "@/db/schema";
import { logAuditEvent } from "@/lib/audit/logger";

type Holiday = typeof publicHoliday.$inferSelect;

/**
 * Logs a change of the holiday list, which the holiday figures are counted from
 * (scenarios/changed-since.ts). It is filed under "rule": the list is part of the
 * Holiday Fairness rule's settings, and the log has no kind of its own for it.
 */
export function logHolidayChange(
  before: Holiday | null,
  after: Holiday | null,
): void {
  const h = after ?? before;
  if (!h) return;
  logAuditEvent({
    entityType: "rule",
    entityId: h.id,
    action: !before ? "created" : !after ? "deleted" : "updated",
    description: `Holiday list: ${h.name}, ${h.date} ${!before ? "added" : !after ? "removed" : "changed"}`,
    previousState: before ? { holiday: before } : undefined,
    newState: after ? { holiday: after } : undefined,
  });
}

/** The holiday in a logged state, as `logHolidayChange` wrote it. */
export const loggedHoliday = (
  state: Record<string, unknown> | null | undefined,
): Pick<Holiday, "name" | "date" | "isActive"> | null =>
  (state?.holiday as Holiday | undefined) ?? null;
