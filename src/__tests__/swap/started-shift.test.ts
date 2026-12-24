/**
 * A swap stops when one of its shifts STARTS (1.37.4). The founder, 2026-12-24,
 * asked whether a shift under way can still be swapped: "Yes, from start". The
 * start is the shift's own start time on the hospital's clock. Every step, both
 * sides, the minute before and the minute itself.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { swapFlow, useSwapClock } from "../helpers/swap-flow";
import { NURSE, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
useSwapClock();

const machineZone = process.env.TZ;
afterEach(() => {
  if (machineZone === undefined) delete process.env.TZ;
  else process.env.TZ = machineZone;
});

const STARTED = /the shift on Tue, Mar 3 has already started/;
const at = (utc: string) => vi.setSystemTime(new Date(utc));

/** The shift of Mar 3, and its last minute before the start and its start, in UTC. */
const KINDS = {
  "day shift, 7:00": {
    def: "ms-day",
    before: "2026-03-03T12:59:00Z",
    start: "2026-03-03T13:00:00Z",
  },
  "night shift, 19:00": {
    def: "ms-night",
    before: "2026-03-04T00:59:00Z",
    start: "2026-03-04T01:00:00Z",
  },
};

describe.each(Object.entries(KINDS))("%s", (_, { def, before, start }) => {
  describe.each(["his", "hers"] as const)("%s", (whose) => {
    const make = () =>
      swapFlow((w) =>
        whose === "his"
          ? [w.put("james", day(3), def), w.put("olivia", day(6), def)]
          : [w.put("james", day(6), def), w.put("olivia", day(3), def)],
      );

    it("one minute before: offered, asked for, agreed to and approved", async () => {
      const w = await make();
      at(before);
      expect(await w.offers()).toEqual({
        hisOnPhone: true,
        hisInWindow: true,
        hersOnPhone: true,
        hersInWindow: true,
        nobody: null,
      });
      const id = await w.asked();
      expect((await w.accept(id)).status).toBe(200);
      expect((await w.validate(id)).body.valid).toBe(true);
      expect((await w.approve(id)).status).toBe(200);
      expect(w.holders()).toEqual(["olivia", "james"]);
    });

    it("at the start: in no list, and no new request, also with both agreed", async () => {
      const w = await make();
      at(start);
      const offers = await w.offers();
      expect([offers.hersOnPhone, offers.hersInWindow]).toEqual([false, false]);
      if (whose === "his") {
        expect([offers.hisOnPhone, offers.hisInWindow]).toEqual([false, false]);
        expect(offers.nobody).toBe(
          "That shift can no longer be swapped: it has already started.",
        );
      }
      const kept = w.everything();
      for (const res of [
        await w.askAs(NURSE("james")),
        await w.askAs({}),
        await w.askAs({}, { bothAgreed: true }),
      ]) {
        expect(res.status).toBe(409);
        expect(res.body.error).toMatch(/it has already started/);
      }
      expect(w.everything()).toEqual(kept);
    });

    it("at the start: a waiting request is refused at her yes, the record, the window and the approval", async () => {
      const w = await make();
      const id = await w.asked();
      at(start);
      await w.expectStopped(id, STARTED);
    });

    it("at the start: a swap both agreed to is not approved, nothing moves", async () => {
      const w = await make();
      const id = await w.agreed();
      at(before);
      expect((await w.validate(id)).body.valid).toBe(true);
      at(start);
      const kept = w.everything();
      const res = await w.approve(id);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(STARTED);
      expect(w.everything()).toEqual(kept);
    });
  });
});

it("a night shift after midnight has started; its date is yesterday", async () => {
  const w = await swapFlow((f) => [
    f.put("james", day(3), "ms-night"),
    f.put("olivia", day(6), "ms-night"),
  ]);
  const id = await w.agreed();
  at("2026-03-04T08:00:00Z"); // 2:00 on Mar 4
  await w.expectStopped(id, STARTED);
});

it("an open request is not approved once the shift has started, and posts nothing", async () => {
  const w = await swapFlow();
  const { body } = await w.askAs(NURSE("james"), {
    targetStaffId: null,
    targetAssignmentId: null,
  });
  at("2026-03-03T13:00:00Z");
  const res = await w.approve(body.id);
  expect(res.status).toBe(409);
  expect(res.body.error).toMatch(STARTED);
  expect(w.everything().openShifts).toEqual([]);
});

it.each(["Asia/Tokyo", "Pacific/Honolulu", "UTC"])(
  "the hospital's clock decides, with the server on %s",
  async (zone) => {
    process.env.TZ = zone;
    const w = await swapFlow();
    const id = await w.agreed();
    at("2026-03-03T12:59:00Z");
    expect((await w.validate(id)).body.valid).toBe(true);
    at("2026-03-03T13:00:00Z");
    await w.expectStopped(id, STARTED);
  },
);

it("under way it leaves To do; when it is over it is a record to close", async () => {
  const w = await swapFlow();
  await w.agreed();
  const swaps = async () => {
    const { loadManagerQueue } = await import("@/lib/queue/manager-queue");
    const q = loadManagerQueue();
    const n = (g: "toDo" | "waiting" | "over") =>
      q[g].filter((l) => l.kind === "swap").length;
    return [n("toDo"), n("waiting"), n("over")];
  };
  expect(await swaps()).toEqual([1, 0, 0]);
  at("2026-03-03T13:00:00Z");
  expect(await swaps()).toEqual([0, 0, 0]);
  at("2026-03-04T01:00:00Z");
  expect(await swaps()).toEqual([0, 0, 1]);
});
