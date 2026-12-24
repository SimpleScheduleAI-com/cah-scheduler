/**
 * A swap changes only a schedule that is still the real one (1.37.3). A request
 * stayed open after its schedule went back to draft and another one was posted,
 * or after it was archived; both nurses could agree and the manager's approval
 * moved the shifts of a schedule nobody works by.
 */
import { describe, expect, it, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { swapFlow, useSwapClock, type SwapFlow } from "../helpers/swap-flow";
import { NURSE, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
useSwapClock();

const NOT_REAL = /archived or replaced by another/;

/** Olivia's shift is in the ICU's schedule. */
const inTwoUnits = () =>
  swapFlow((w) => [w.put("james", day(3)), w.put("olivia", day(5), "icu-day")]);

const CASES: [string, () => Promise<SwapFlow>, (w: SwapFlow) => void][] = [
  [
    "went back to draft and another one was posted",
    swapFlow,
    (w) => w.supersede(),
  ],
  ["was archived", swapFlow, (w) => w.archive()],
  [
    "of the colleague's shift was replaced",
    inTwoUnits,
    (w) => w.supersede("icu"),
  ],
  [
    "was replaced on the colleague's date only",
    swapFlow,
    (w) => w.supersede("ms", day(5), day(6)),
  ],
];

describe.each(CASES)("the schedule %s", (_, make, change) => {
  it("before the request: not offered, and refused when it is asked for", async () => {
    const w = await make();
    change(w);
    const offers = await w.offers();
    expect([offers.hersOnPhone, offers.hersInWindow]).toEqual([false, false]);
    const before = w.everything();
    for (const who of [NURSE("james"), {}]) {
      const res = await w.askAs(who);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(NOT_REAL);
    }
    expect(w.everything()).toEqual(before);
  });

  it("after the request: no yes, no approval, nothing changes", async () => {
    const w = await make();
    const id = await w.asked();
    change(w);
    await w.expectStopped(id, NOT_REAL);
    expect(w.holders()).toEqual(["james", "olivia"]);
  });

  it("after both agreed and the manager's window said yes: not approved", async () => {
    const w = await make();
    const id = await w.agreed();
    expect((await w.validate(id)).body.valid).toBe(true);
    // Marks of overtime are written with the owners: they stay too.
    w.db.update(w.schema.assignment).set({ isOvertime: true }).run();
    change(w);
    const before = w.everything();
    const res = await w.approve(id);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(NOT_REAL);
    expect(w.everything()).toEqual(before);
  });
});

describe("a schedule that is still the real one", () => {
  it("the swap goes through, from the lists to the approval", async () => {
    const w = await swapFlow();
    expect(await w.offers()).toMatchObject({
      hisOnPhone: true,
      hisInWindow: true,
      hersOnPhone: true,
      hersInWindow: true,
    });
    expect((await w.approve(await w.agreed())).status).toBe(200);
    expect(w.holders()).toEqual(["olivia", "james"]);
  });

  it("a newer draft with nobody in it does not replace a draft people work in", async () => {
    const w = await swapFlow();
    w.db
      .update(w.schema.schedule)
      .set({ status: "draft", publishedAt: null, createdAt: "2026-02-01" })
      .where(w.eq(w.schema.schedule.id, "ms"))
      .run();
    w.db
      .insert(w.schema.schedule)
      .values({
        id: "empty",
        name: "Empty",
        unit: "Med-Surg",
        startDate: day(2),
        endDate: day(29),
        status: "draft",
        createdAt: "2026-02-20",
      })
      .run();
    expect((await w.offers()).hersInWindow).toBe(true);
    expect((await w.approve(await w.agreed())).status).toBe(200);
    expect(w.holders()).toEqual(["olivia", "james"]);
  });

  it("only the date that was replaced is closed: another pair of the same schedule goes through", async () => {
    const w = await swapFlow((f) => [
      f.put("james", day(3)),
      f.put("olivia", day(10)),
    ]);
    const id = await w.agreed();
    // "ms" stays posted; the new one is posted for Mar 5 and 6 only.
    w.supersede("ms", day(5), day(6));
    w.db
      .update(w.schema.schedule)
      .set({ status: "published", publishedAt: "2026-02-01T00:00:00.000Z" })
      .where(w.eq(w.schema.schedule.id, "ms"))
      .run();
    expect((await w.approve(id)).status).toBe(200);
  });
});

it("an archived schedule that had been posted still counts as worked, and still cannot be swapped", async () => {
  const w = await swapFlow();
  const id = await w.agreed();
  w.archive();
  const { loadRealWork } = await import("@/lib/history/load-real-work");
  const real = loadRealWork();
  for (const d of [3, 5])
    expect(real.counts({ scheduleId: "ms", date: day(d) })).toBe(true);
  await w.expectStopped(id, NOT_REAL);
});

it("an open request is not approved either, and no shift is posted", async () => {
  const w = await swapFlow();
  const { body } = await w.askAs(NURSE("james"), {
    targetStaffId: null,
    targetAssignmentId: null,
  });
  w.supersede();
  const before = w.everything();
  const res = await w.approve(body.id);
  expect(res.status).toBe(409);
  expect(res.body.error).toMatch(NOT_REAL);
  expect(w.everything()).toEqual(before);
});

it("replaced while the approval of an open request looks for candidates: refused inside the save", async () => {
  const w = await swapFlow();
  const { body } = await w.askAs(NURSE("james"), {
    targetStaffId: null,
    targetAssignmentId: null,
  });
  const search = await import("@/lib/coverage/find-candidates");
  const real = search.findCandidatesForShift;
  const spy = vi
    .spyOn(search, "findCandidatesForShift")
    .mockImplementation(async (...args) => {
      const found = await real(...args);
      w.supersede();
      return found;
    });
  try {
    const res = await w.approve(body.id);
    expect(spy).toHaveBeenCalled();
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(NOT_REAL);
  } finally {
    spy.mockRestore();
  }
  expect(w.assignmentRow(w.mine)).toMatchObject({
    staffId: "james",
    status: "assigned",
  });
  expect(w.everything().openShifts).toEqual([]);
});

it("the request can still be denied, which is the way out the message gives", async () => {
  const w = await swapFlow();
  const id = await w.agreed();
  w.supersede();
  expect((await w.approve(id)).body.error).toMatch(/Deny this request\.$/);
  expect((await w.deny(id)).status).toBe(200);
});
