/**
 * A shift that is over is not swapped (1.37.3): the record says who worked it,
 * and attendance, overtime and pay follow from it. A request made while both
 * shifts were ahead could be agreed to and approved after one had been worked.
 * "Over" is the shift's real end on the hospital's clock. Since 1.37.4 a swap
 * stops at the start (started-shift.test.ts); after the end the reason is "over".
 */
import { describe, expect, it, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { swapFlow, useSwapClock } from "../helpers/swap-flow";
import { NURSE, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
useSwapClock();

const STARTED = /the shift on \w{3}, Mar \d+ has already started/;
const OVER = /the shift on \w{3}, Mar \d+ is already over/;
/** The hospital is in US Central: 6 hours behind UTC until Mar 8, 2026, then 5. */
const at = (utc: string) => vi.setSystemTime(new Date(utc));

const shifts = {
  "his shift is over": () => swapFlow(),
  "her shift is over": () =>
    swapFlow((w) => [w.put("james", day(5)), w.put("olivia", day(3))]),
};

describe.each(Object.entries(shifts))("%s", (_, make) => {
  it("before she answers: her yes and the approval are refused", async () => {
    const w = await make();
    const id = await w.asked();
    at("2026-03-04T18:00:00Z");
    await w.expectStopped(id, OVER);
    expect(w.holders()).toEqual(["james", "olivia"]);
  });

  it("after both agreed and the window said yes: the approval is refused and no hour or mark moves", async () => {
    const w = await make();
    const id = await w.agreed();
    expect((await w.validate(id)).body.valid).toBe(true);
    w.db.update(w.schema.assignment).set({ isOvertime: true }).run();
    at("2026-03-04T18:00:00Z");
    const before = w.everything();
    const res = await w.approve(id);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(OVER);
    expect(w.everything()).toEqual(before);
  });

  it("is offered in no list and refused as a new request", async () => {
    const w = await make();
    at("2026-03-04T18:00:00Z");
    const offers = await w.offers();
    expect([offers.hersOnPhone, offers.hersInWindow]).toEqual([false, false]);
    const before = w.everything();
    for (const who of [NURSE("james"), {}]) {
      const res = await w.askAs(who);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/is already over/);
    }
    expect(w.everything()).toEqual(before);
  });
});

it("both shifts are over", async () => {
  const w = await swapFlow();
  const id = await w.asked();
  at("2026-03-09T18:00:00Z");
  await w.expectStopped(id, OVER);
});

it("a shift that ended earlier today is over, though its date is today", async () => {
  const w = await swapFlow();
  const id = await w.agreed();
  at("2026-03-04T01:30:00Z"); // 19:30 on Mar 3; the shift ended at 19:00
  const offers = await w.offers();
  expect([offers.hisOnPhone, offers.hisInWindow]).toEqual([false, false]);
  expect((await w.askAs(NURSE("james"))).status).toBe(409);
  expect((await w.approve(id)).body.error).toMatch(OVER);
});

describe("a night shift ends the next morning", () => {
  const night = () =>
    swapFlow((w) => [
      w.put("james", day(3), "ms-night"),
      w.put("olivia", day(6), "ms-night"),
    ]);

  it("is not over at midnight, but it has started: at 3:00 every step is refused", async () => {
    const w = await night();
    const id = await w.asked();
    at("2026-03-04T09:00:00Z");
    await w.expectStopped(id, STARTED);
    expect(w.holders()).toEqual(["james", "olivia"]);
  });

  it("is over at 7:00", async () => {
    const w = await night();
    const id = await w.agreed();
    at("2026-03-04T12:59:00Z");
    await w.expectStopped(id, STARTED);
    at("2026-03-04T13:00:00Z");
    await w.expectStopped(id, OVER);
  });

  it("ends at 7:00 on the night the clocks change too", async () => {
    const w = await swapFlow((f) => [
      f.put("james", day(7), "ms-night"),
      f.put("olivia", day(12), "ms-night"),
    ]);
    const id = await w.agreed();
    at("2026-03-08T11:59:00Z"); // 6:59, already on summer time
    await w.expectStopped(id, STARTED);
    at("2026-03-08T12:00:00Z");
    await w.expectStopped(id, OVER);
  });
});

describe("asks the hospital's clock, not the machine's", () => {
  // 8:00 on Mar 3 in Texas, 4:00 in Hawaii; the shift starts at 7:00.
  it.each([
    ["America/Chicago", 409],
    ["Pacific/Honolulu", 200],
  ])("in %s the approval answers %i", async (zone, status) => {
    process.env.HOSPITAL_TIME_ZONE = zone;
    const w = await swapFlow();
    const id = await w.agreed();
    at("2026-03-03T14:00:00Z");
    expect((await w.approve(id)).status).toBe(status);
  });
});

it("two shifts still ahead are swapped as before, days after the request", async () => {
  const w = await swapFlow((f) => [
    f.put("james", day(12)),
    f.put("olivia", day(14)),
  ]);
  const id = await w.asked();
  at("2026-03-09T18:00:00Z");
  expect((await w.accept(id)).status).toBe(200);
  expect((await w.approve(id)).status).toBe(200);
  expect(w.holders()).toEqual(["olivia", "james"]);
});

it("an open request for a shift that is over is not approved and posts nothing", async () => {
  const w = await swapFlow();
  const { body } = await w.askAs(NURSE("james"), {
    targetStaffId: null,
    targetAssignmentId: null,
  });
  at("2026-03-04T18:00:00Z");
  const before = w.everything();
  const res = await w.approve(body.id);
  expect(res.status).toBe(409);
  expect(res.body.error).toMatch(OVER);
  expect(w.everything()).toEqual(before);
});
