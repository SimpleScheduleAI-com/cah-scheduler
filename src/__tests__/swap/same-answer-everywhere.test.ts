/**
 * Every step of a swap gives the same answer about the same facts (1.37.3): the
 * lists, the request, her yes, the manager's window and the approval. The lists
 * offered swaps for a shift that was confirmed or cancelled, which the request
 * then refused. `p` has the fact and works Mar 10, `o` works Mar 12; each fact is
 * tried on the nurse who asks and on her colleague.
 */
import { describe, expect, it, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { swapFlow, useSwapClock, type SwapFlow } from "../helpers/swap-flow";
import { NURSE, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
useSwapClock();

type Who = "james" | "olivia";
interface Fact {
  /** What is true of `p`; `id` is p's assignment. */
  is: (w: SwapFlow, p: Who, id: string) => void;
  /** The shift definitions of p and o. */
  defs?: [string, string];
  /** p's or o's shift carries the charge duty. */
  chargeOf?: "o";
}

const set = (
  w: SwapFlow,
  id: string,
  over: Partial<typeof w.schema.assignment.$inferInsert>,
) =>
  w.db
    .update(w.schema.assignment)
    .set(over)
    .where(w.eq(w.schema.assignment.id, id))
    .run();
const status =
  (to: "confirmed" | "called_out" | "swapped" | "cancelled" | "flexed") =>
  (w: SwapFlow, _p: Who, id: string) =>
    set(w, id, { status: to });
const person = (
  w: SwapFlow,
  p: Who,
  over: Partial<typeof w.schema.staff.$inferInsert>,
) =>
  w.db.update(w.schema.staff).set(over).where(w.eq(w.schema.staff.id, p)).run();

/** p's shift itself cannot change hands: refused with 409 once a request waits. */
const ABOUT_THE_SHIFT: Record<string, Fact> = {
  confirmed: { is: status("confirmed") },
  "called out": { is: status("called_out") },
  "given away": { is: status("swapped") },
  cancelled: { is: status("cancelled") },
  flexed: { is: status("flexed") },
  "left by a replaced schedule": {
    is: (w, _p, id) =>
      set(w, id, { status: "cancelled", notes: w.REPLACED_NOTE }),
  },
  "in a replaced schedule": {
    is: (w) => w.supersede("ms", day(10), day(10)),
  },
  "in an archived schedule": {
    is: (w) => w.archive("icu"),
    defs: ["icu-day", "ms-day"],
  },
  "under way": {
    is: () => {
      vi.setSystemTime(new Date("2026-03-10T17:00:00Z"));
    },
  },
  over: {
    is: () => {
      vi.setSystemTime(new Date("2026-03-11T18:00:00Z"));
    },
  },
};

/** A rule keeps p off o's shift: refused with 422. */
const A_RULE: Record<string, Fact> = {
  "on approved leave": {
    is: (w, p) =>
      w.db
        .insert(w.schema.staffLeave)
        .values({
          staffId: p,
          leaveType: "vacation",
          startDate: day(12),
          endDate: day(13),
          status: "approved",
        })
        .run(),
  },
  "PRN and did not offer the date": {
    is: (w, p) => {
      person(w, p, { employmentType: "per_diem" });
      w.offersDates(p, [day(10)]);
    },
  },
  "not trained for the unit": {
    is: (w, p) => person(w, p, { crossTrainedUnits: [] }),
    defs: ["ms-day", "icu-day"],
  },
  "not able to be charge": {
    is: (w, p) => person(w, p, { isChargeNurseQualified: false }),
    chargeOf: "o",
  },
  "short of rest": {
    is: (w, p) => {
      w.put(p, day(11), "ms-night");
    },
  },
  "past five days in a row": {
    is: (w, p) => {
      for (const d of [13, 14, 15, 16, 17]) w.put(p, day(d), "ms-short");
    },
  },
  "past 60 hours in seven days": {
    is: (w, p) => {
      for (const d of [13, 14, 16, 17, 18]) w.put(p, day(d));
    },
  },
};

const make = (fact: Fact, p: Who) =>
  swapFlow((w) => {
    const [pDef, oDef] = fact.defs ?? ["ms-day", "ms-day"];
    const o = p === "james" ? "olivia" : "james";
    const his = w.put(p, day(10), pDef);
    const hers = w.put(o, day(12), oDef, {
      isChargeNurse: fact.chargeOf === "o",
    });
    return p === "james" ? [his, hers] : [hers, his];
  });

/** Each step that would move the swap on, over a waiting request. */
async function laterSteps(w: SwapFlow) {
  w.unanswered("waiting", [w.mine, "james"], [w.theirs, "olivia"]);
  const accept = await w.accept("waiting");
  const window = await w.validate("waiting");
  const recorded = await w.decide("waiting", {
    action: "record-agreement",
    staffId: "olivia",
  });
  // Agreed before the fact came true.
  w.ask("agreed", [w.mine, "james"], [w.theirs, "olivia"]);
  const approve = await w.approve("agreed");
  return {
    accept: accept.status,
    window: window.body.valid,
    recorded: recorded.status,
    approve: approve.status,
  };
}

describe.each(["james", "olivia"] as const)("%s", (p) => {
  const asks = p === "james";

  it.each(Object.entries(ABOUT_THE_SHIFT))(
    "whose shift is %s: refused at every step",
    async (_, fact) => {
      const w = await make(fact, p);
      const id = asks ? w.mine : w.theirs;
      fact.is(w, p, id);
      const before = w.kept();
      const offers = await w.offers();
      expect([offers.hersOnPhone, offers.hersInWindow]).toEqual([false, false]);
      // His own shift is not in the forms either, and the window says why.
      if (asks) {
        expect([offers.hisOnPhone, offers.hisInWindow]).toEqual([false, false]);
        expect(offers.nobody).toMatch(/^That shift can no longer be swapped/);
      }
      for (const who of [NURSE("james"), {}])
        expect((await w.askAs(who)).status).toBe(409);
      expect(w.kept()).toEqual(before);
      expect(await laterSteps(w)).toEqual({
        accept: 409,
        window: false,
        recorded: 409,
        approve: 409,
      });
      expect(w.kept().assignments).toEqual(before.assignments);
    },
  );

  it.each(Object.entries(A_RULE))(
    "who is %s: refused at every step",
    async (_, fact) => {
      const w = await make(fact, p);
      if (fact.chargeOf)
        person(w, asks ? "olivia" : "james", {
          isChargeNurseQualified: true,
          icuCompetencyLevel: 4,
        });
      fact.is(w, p, asks ? w.mine : w.theirs);
      const before = w.kept();
      const offers = await w.offers();
      expect([offers.hersOnPhone, offers.hersInWindow]).toEqual([false, false]);
      for (const who of [NURSE("james"), {}])
        expect((await w.askAs(who)).status).toBe(422);
      expect(w.kept()).toEqual(before);
      expect(await laterSteps(w)).toEqual({
        accept: 422,
        window: false,
        recorded: 422,
        approve: 422,
      });
      expect(w.kept().assignments).toEqual(before.assignments);
    },
  );

  it("whose shift now belongs to another nurse: refused at every step", async () => {
    const w = await make({ is: () => {} }, p);
    set(w, asks ? w.mine : w.theirs, { staffId: "extra" });
    const offers = await w.offers();
    expect(offers.hersOnPhone).toBe(false);
    if (asks) expect(offers.hisOnPhone).toBe(false);
    else expect(offers.hersInWindow).toBe(false);
    expect((await w.askAs(NURSE("james"))).status).toBe(asks ? 403 : 400);
    expect(await laterSteps(w)).toEqual({
      accept: 409,
      window: false,
      recorded: 409,
      approve: 409,
    });
  });
});

it("a shift that does not exist is offered for nothing and cannot be asked for", async () => {
  const w = await make({ is: () => {} }, "james");
  for (const over of [
    { requestingAssignmentId: "none" },
    { targetAssignmentId: "none" },
  ])
    expect((await w.askAs(NURSE("james"), over)).status).toBe(404);
  const { swapColleagues } = await import("@/lib/swap/swap-colleagues");
  expect(swapColleagues("none")).toBeNull();
});

it("a pair nothing stands in the way of passes every step", async () => {
  const w = await make({ is: () => {} }, "james");
  expect(await w.offers()).toEqual({
    hisOnPhone: true,
    hisInWindow: true,
    hersOnPhone: true,
    hersInWindow: true,
    nobody: null,
  });
  const id = await w.asked();
  expect((await w.accept(id)).status).toBe(200);
  expect((await w.validate(id)).body).toMatchObject({
    valid: true,
    violations: [],
  });
  expect((await w.approve(id)).status).toBe(200);
  expect(w.holders()).toEqual(["olivia", "james"]);
});

it("a long list reads the schedules once, not once for each shift in it", async () => {
  const w = await make({ is: () => {} }, "james");
  for (const d of [14, 16, 18, 20, 22, 24, 26]) w.put("olivia", day(d));
  const { swapColleagues } = await import("@/lib/swap/swap-colleagues");
  // Every reading of all schedules starts with this query.
  const spy = vi.spyOn(w.db, "selectDistinct");
  const list = swapColleagues(w.mine)!;
  const n = spy.mock.calls.length;
  spy.mockRestore();
  const shifts = list.colleagues.flatMap((c) => c.assignmentIds).length;
  expect(shifts).toBeGreaterThanOrEqual(6);
  // Once for the list, and once for each shift whose surroundings are read.
  expect(n).toBeLessThanOrEqual(shifts + 3);
});
