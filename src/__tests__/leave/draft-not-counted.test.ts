/**
 * What the manager reads after approving or cancelling leave when a draft is not
 * the real schedule (browser test of 1.37.3): "fill it before posting" asked for
 * work on a draft that a posted schedule had replaced, and "Tue, Jan 5; Tue,
 * Jan 5" named two shifts of one date without telling them apart.
 */
import { describe, expect, it, vi } from "vitest";
import {
  leaveCancelledSentence,
  leaveOutcomeSentence,
} from "@/lib/leave/leave-outcome";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

const REASON = "a published schedule covers Mar 2 to Mar 15";

async function world() {
  const w = await leaveWorld();
  for (const id of ["away", "ann"]) w.person(id);
  // "ms" is posted for Mar 2 to 15; the draft runs to Mar 29.
  w.db
    .update(w.schema.schedule)
    .set({ endDate: "2026-03-15" })
    .where(w.eq(w.schema.schedule.id, "ms"))
    .run();
  w.addSchedule("March draft", "draft");
  w.work("ann", day(25), "March draft");
  return w;
}

describe("leave approved over a draft", () => {
  it("where a posted schedule covers the date: not counted, and no work", async () => {
    const w = await world();
    w.work("away", day(10), "March draft");
    const { body } = await w.approve(w.leave("away", day(10)));
    expect(body.outcome.drafts).toEqual([
      { name: "March draft", shifts: 1, notCounted: REASON },
    ]);
    expect(leaveOutcomeSentence(body.outcome)).toBe(
      `1 shift was removed from the draft "March draft", which is not counted on that date (${REASON}), so there is nothing to fill.`,
    );
  });

  it("where the draft is the real one: fill it, as before", async () => {
    const w = await world();
    w.work("away", day(20), "March draft");
    const { body } = await w.approve(w.leave("away", day(20)));
    expect(body.outcome.drafts).toEqual([{ name: "March draft", shifts: 1 }]);
    expect(leaveOutcomeSentence(body.outcome)).toBe(
      '1 shift was removed from the draft "March draft" (fill it before posting).',
    );
  });

  it("some dates of the draft count and some do not: each said", async () => {
    const w = await world();
    for (const d of [9, 10, 20]) w.work("away", day(d), "March draft");
    const { body } = await w.approve(w.leave("away", day(9), day(20)));
    expect(leaveOutcomeSentence(body.outcome)).toBe(
      `1 shift was removed from the draft "March draft" (fill it before posting); 2 shifts were removed from the draft "March draft", which is not counted on those dates (${REASON}), so there is nothing to fill.`,
    );
  });
});

describe("leave cancelled, with two shifts on one date", () => {
  it("one posted, one in a draft: two shifts, told apart", async () => {
    const w = await world();
    w.work("away", day(10));
    w.work("away", day(10), "March draft");
    const id = w.leave("away", day(10));
    await w.approve(id);
    const { body } = await w.decide(id, {
      status: "cancelled",
      cancelReason: "Trip called off",
    });
    // Not one shift twice: one in each schedule.
    expect(
      body.outcome.putBack.map((s: { draft: string | null }) => s.draft),
    ).toEqual([null, "March draft"]);
    expect(leaveCancelledSentence(body.outcome, "Ann Lee")).toBe(
      'Ann Lee is back on 2 shifts: Tue, Mar 10 (Day Shift, Med-Surg) in the posted schedule; Tue, Mar 10 (Day Shift, Med-Surg) in the draft "March draft".',
    );
  });

  it.each([
    [day(10), false],
    [day(20), true],
  ])(
    "not put back in the draft on %s: 'still needs cover' only where it counts",
    async (date, needsCover) => {
      const w = await world();
      w.work("away", date, "March draft");
      const id = w.leave("away", date);
      await w.approve(id);
      // Other work stands in the way of her return.
      w.put("away", date, "icu-day");
      const { body } = await w.decide(id, {
        status: "cancelled",
        cancelReason: "Trip called off",
      });
      expect(body.outcome.notPutBack).toMatchObject([
        { draft: "March draft", coverOpen: needsCover },
      ]);
    },
  );

  it("two of one schedule are told apart by their shift; other dates stay short", () => {
    const at = (date: string, shift: string) => ({ date, shift, draft: null });
    expect(
      leaveCancelledSentence(
        {
          putBack: [
            at(day(5), "Day Shift, Med-Surg"),
            at(day(5), "Night Shift, Med-Surg"),
            at(day(6), "Day Shift, Med-Surg"),
          ],
          notPutBack: [],
          alreadyOver: 0,
        },
        "Ann Lee",
      ),
    ).toBe(
      "Ann Lee is back on 3 shifts: Thu, Mar 5 (Day Shift, Med-Surg); Thu, Mar 5 (Night Shift, Med-Surg); Fri, Mar 6.",
    );
  });
});
