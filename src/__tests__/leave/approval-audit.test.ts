/**
 * Tests for PUT /api/staff-leave/[id]: the audit trail and the messages of an
 * approval. On the real route and a scratch database.
 *
 * 1. A cancelled shift within the callout threshold makes a callout, and the
 *    audit event names the NEW CALLOUT's id (not the assignment id).
 * 2. The audit description has the staff member's name, not the id.
 * 3. Beyond the threshold an open shift is made and logged with its own id.
 * 4. Urgent with at least one full day to go: every eligible nurse is told
 *    (2026-09-13, Dr. Tara demo: a night charge nurse's leave 6 days out went
 *    down the callout path and no nurse heard the shift was vacant). Same-day
 *    shifts stay silent: the manager is on the phone.
 */
import { describe, it, expect, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

const STAFF_ID = "staff-uuid-001";

/** Alice's one shift on `date`, and her leave that day approved. */
async function approvedLeaveOn(date: string) {
  const w = await leaveWorld();
  w.person(STAFF_ID, { firstName: "Alice", lastName: "Johnson" });
  w.person("james");
  const shift = w.work(STAFF_ID, date);
  w.leave(STAFF_ID, date);
  expect((await w.approve()).status).toBe(200);
  return { ...w, shift };
}

describe("PUT /api/staff-leave/[id]: leave approval audit trail", () => {
  it("the callout's audit event names the callout and the nurse", async () => {
    const w = await approvedLeaveOn(day(5));
    const [callout] = w.snapshot().callouts;
    const [audit, ...more] = w.audits("callout_logged");
    expect(more).toEqual([]);
    expect(audit.entityType).toBe("callout");
    expect(audit.entityId).toBe(callout.id);
    expect(audit.entityId).not.toBe(w.shift);
    expect(audit.description).toContain("Alice Johnson");
    expect(audit.description).not.toContain(STAFF_ID);
  });

  it("the open shift's audit event names the open shift", async () => {
    const w = await approvedLeaveOn(day(20));
    const [posting] = w.snapshot().openShifts;
    expect(w.audits("open_shift_created")).toEqual([
      expect.objectContaining({
        entityType: "open_shift",
        entityId: posting.id,
      }),
    ]);
  });

  it("4 days out (inside the 7-day threshold): a callout, and callout_posted to eligible nurses only", async () => {
    const w = await approvedLeaveOn(day(6));
    expect(w.audits("callout_logged")).toHaveLength(1);
    const posted = w.notes("callout_posted");
    expect(posted.map((n) => n.staffId)).toEqual(["james"]); // no agency, not the leaver
    expect(posted[0].title).toMatch(/urgent/i);
    expect(posted[0].body).toContain("in 4 days");
    expect(w.notes("open_shift_posted")).toEqual([]);
  });

  it("same-day shift: callout only, nobody is notified", async () => {
    const w = await approvedLeaveOn(day(2));
    expect(w.audits("callout_logged")).toHaveLength(1);
    expect(w.notes("callout_posted")).toEqual([]);
  });

  it.each([
    ["the threshold day itself is a callout", day(9), 1, 0],
    ["the day after it is an open shift", day(10), 0, 1],
  ])("%s", async (_, date, callouts, openShifts) => {
    const after = (await approvedLeaveOn(date)).snapshot();
    expect(after.callouts).toHaveLength(callouts);
    expect(after.openShifts).toHaveLength(openShifts);
  });

  it("beyond the threshold: open_shift_posted, not callout_posted", async () => {
    const w = await approvedLeaveOn(day(22));
    expect(w.notes("open_shift_posted").map((n) => n.staffId)).toEqual([
      "james",
    ]);
    expect(w.notes("callout_posted")).toEqual([]);
  });
});
