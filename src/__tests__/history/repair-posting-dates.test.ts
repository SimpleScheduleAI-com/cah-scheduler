/**
 * Schedules withdrawn before 1.34.0 kept their posting date; the repair at
 * server start clears it from the change log (1.34.1). Scratch database.
 */
import { expect, it } from "vitest";
import { swapWorld, useSwapDatabase } from "../helpers/swap-world";

useSwapDatabase();

type Entry = [action: string, before?: string, after?: string];

async function world() {
  const w = await swapWorld();
  const schedule = (
    id: string,
    status: "draft" | "published" | "archived",
    entries: Entry[],
  ) => {
    w.db
      .insert(w.schema.schedule)
      .values({
        id,
        name: id,
        unit: "Med-Surg",
        startDate: "2026-01-05",
        endDate: "2026-02-01",
        status,
        publishedAt: "2026-01-01T00:00:00.000Z",
      })
      .run();
    entries.forEach(([action, before, after], i) =>
      w.db
        .insert(w.schema.exceptionLog)
        .values({
          entityType: "schedule",
          entityId: id,
          action: action as "published",
          description: action,
          performedBy: "test",
          previousState: before ? { status: before } : null,
          newState: after ? { status: after } : null,
          createdAt: `2026-01-0${i + 1} 08:00:00`,
        })
        .run(),
    );
  };
  const postedAt = (id: string) =>
    w.db
      .select()
      .from(w.schema.schedule)
      .where(w.eq(w.schema.schedule.id, id))
      .get()!.publishedAt;
  const { repairPostingDates } =
    await import("@/lib/history/repair-posting-dates");
  return { schedule, postedAt, repairPostingDates };
}

it("clears the date only when the last posting entry is a withdrawal, and a second run changes nothing", async () => {
  const w = await world();
  w.schedule("withdrawn", "draft", [["published"], ["unpublished"]]);
  w.schedule("withdrawn-archived", "archived", [
    ["published"],
    ["unpublished"],
    ["updated", "draft", "archived"],
  ]);
  w.schedule("old-wording", "archived", [
    ["published"],
    ["updated", "published", "draft"],
  ]);
  w.schedule("made-a-draft-again", "archived", [
    ["published"],
    ["archived", "published", "archived"],
    ["updated", "archived", "draft"],
    ["archived", "draft", "archived"],
  ]);
  w.schedule("posted-again", "archived", [
    ["published"],
    ["unpublished"],
    ["published"],
  ]);
  w.schedule("ran", "archived", [["published"]]);
  w.schedule("no-entry", "archived", []);
  w.schedule("live", "published", [["published"]]);

  expect(w.repairPostingDates()).toBe(4);
  for (const id of [
    "withdrawn",
    "withdrawn-archived",
    "old-wording",
    "made-a-draft-again",
  ])
    expect([id, w.postedAt(id)]).toEqual([id, null]);
  for (const id of ["posted-again", "ran", "no-entry", "live"])
    expect([id, w.postedAt(id)]).toEqual([id, "2026-01-01T00:00:00.000Z"]);
  expect(w.repairPostingDates()).toBe(0);
});
