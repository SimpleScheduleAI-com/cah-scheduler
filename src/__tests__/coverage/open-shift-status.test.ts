/**
 * "Contact Agency" records a request and assigns nobody (browser test
 * 2026-12-22: the message said "Coverage assigned" and the row left the list).
 */
import { describe, expect, it, vi } from "vitest";
import {
  agencyAskText,
  agencyRequestedText,
  agencyRole,
  openShiftStatusBadge,
  stillNeedsNurse,
} from "@/lib/coverage/open-shift-status";
import { visibleCandidates } from "@/lib/coverage/visible-candidates";
import {
  GENERATED_AGAIN,
  putBackReason,
} from "@/lib/schedules/replace-reasons";
import { day, fillWorld } from "../helpers/fill-world";
import { useSwapClock } from "../helpers/swap-flow";
import { NURSE, request, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
// The shifts are in March 2026: a swap of one that is over is refused (1.37.3).
useSwapClock();

describe("an agency request", () => {
  it("leaves the place open: listed, counted, and it can still be filled or cancelled", async () => {
    const w = await fillWorld();
    for (const id of ["out", "ann"]) w.person(id);
    const o = w.openShiftRow(w.put("out", day(4)));
    const asked = await w.putOpenShift(o, {
      action: "approve",
      selectedStaffId: "agency",
    });
    expect(asked.status).toBe(200);
    expect(asked.body.status).toBe("approved");
    expect(stillNeedsNurse(asked.body.status)).toBe(true);
    const log = w.auditOf(o);
    expect(log.map((a) => a.action)).toEqual(["agency_called"]);
    expect(log[0].description).toBe(
      "Agency request recorded. Nobody is assigned yet: the shift still needs a nurse.",
    );
    const counts = await (await import("@/app/api/notifications/route")).GET();
    expect((await counts.json()).openShiftsCount).toBe(1);

    const filled = await w.putOpenShift(o, {
      action: "approve",
      selectedStaffId: "ann",
      source: "overtime",
    });
    expect(filled.status).toBe(200);
    expect(filled.body.status).toBe("filled");
  });

  it("the message says what was recorded and that nobody is assigned", () => {
    expect(
      agencyRequestedText({ role: "RN", unit: "ICU", date: "Jan 4, 2027" }),
    ).toBe(
      "Agency request recorded for RN, ICU, Jan 4, 2027. Nobody is assigned yet.",
    );
  });
});

describe("an agency request for a charge place", () => {
  const place = { unit: "ICU", date: "Fri, Jan 8" };
  it("asks for a charge-qualified RN by unit and date when nobody on staff can", () => {
    expect(agencyAskText({ ...place, charge: true, nobodyOnStaff: true })).toBe(
      "Nobody on your staff can take this charge place. Ask an agency for: charge-qualified RN, ICU, Fri, Jan 8. This records the request; it does not assign anybody.",
    );
    expect(
      agencyAskText({ ...place, charge: true, nobodyOnStaff: false }),
    ).toBe(
      "Ask an agency for: charge-qualified RN, ICU, Fri, Jan 8. This records the request; it does not assign anybody.",
    );
  });
  it("any other place reads as before", () => {
    expect(
      agencyAskText({ ...place, charge: false, nobodyOnStaff: true }),
    ).toBe(
      "Ask an agency for a nurse. This records the request; it does not assign anybody.",
    );
    expect(agencyRole("RN", true)).toBe("charge-qualified RN");
    expect(agencyRole("LVN", false)).toBe("LVN");
  });
});

describe("the status shown", () => {
  const label = (over: Partial<Parameters<typeof openShiftStatusBadge>[0]>) =>
    openShiftStatusBadge({
      status: "pending_approval",
      reason: "other",
      ...over,
    });

  it("is the same for every place none of the own staff can take", () => {
    const nobodyReason = "Nobody from your own staff can take this shift.";
    expect(label({ nobodyReason })).toEqual(
      label({ status: "no_candidates", nobodyReason }),
    );
    expect(label({ nobodyReason }).label).toBe("No Candidates");
    expect(label({}).label).toBe("Pending Approval");
    expect(label({ status: "approved", nobodyReason }).label).toBe(
      "Agency requested",
    );
  });

  it("a request closed because the schedule was generated again says so", () => {
    expect(
      label({
        status: "cancelled",
        reason: "leave_approved",
        notes: GENERATED_AGAIN,
      }),
    ).toMatchObject({ label: "Cancelled", detail: GENERATED_AGAIN });
    // The nurse is working again: not "Staff still on leave".
    const back = putBackReason("Ann Lee");
    expect(back).toBe("Ann Lee was put back on the shift");
    expect(
      label({ status: "cancelled", reason: "leave_approved", notes: back }),
    ).toMatchObject({ label: "Cancelled", detail: back });
    expect(
      label({ status: "cancelled", reason: "leave_approved" }),
    ).toMatchObject({ label: "Coverage Waived" });
  });
});

it("a list shows three of each group, then everybody", () => {
  const list = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
    n,
    isEligible: n <= 4,
  }));
  expect(visibleCandidates(list, false).map((c) => c.n)).toEqual([
    1, 2, 3, 5, 6, 7,
  ]);
  expect(visibleCandidates(list, true)).toHaveLength(8);
  expect(visibleCandidates([{ n: 1 }, { n: 2 }], false)).toHaveLength(2);
});

describe("the reasons nobody can take a place, and a refusal", () => {
  it("speaks to the nurse as you, and to the manager by name", async () => {
    const w = await fillWorld();
    for (const id of ["out", "ann"]) w.person(id);
    w.person("prn", { employmentType: "per_diem" });
    const o = w.openShiftRow(w.put("out", day(4)));
    const route = await import("@/app/api/my/open-shifts/[id]/interest/route");
    const res = await route.POST(
      request("POST", "/x", {}, NURSE("prn")) as never,
      { params: Promise.resolve({ id: o }) },
    );
    expect((await res.json()).error).toContain(
      "You are per diem and did not offer this date.",
    );
    const manager = await w.fillBy("approve", o, "prn");
    expect(JSON.stringify(manager.body)).toContain(
      "prn Test is PRN and did not offer this date.",
    );
  });

  it("counts each nurse once, so the numbers add up to the total", async () => {
    const w = await fillWorld();
    for (const id of ["out", "ann", "bea"]) w.person(id);
    w.person("prn", { employmentType: "per_diem" });
    // ann is on leave that day AND working an overlapping shift.
    w.put("ann", day(4), "ms-short");
    w.put("bea", day(4), "ms-short");
    w.db
      .insert(w.schema.staffLeave)
      .values({
        staffId: "ann",
        leaveType: "vacation",
        startDate: day(4),
        endDate: day(4),
        status: "approved",
      })
      .run();
    const a = w.put("out", day(4));
    w.openShiftRow(a);
    const { findCandidatesForShift } =
      await import("@/lib/coverage/find-candidates");
    const { nobodyReason } = await findCandidatesForShift(
      w.assignmentRow(a).shiftId,
      "out",
    );
    const [total, ...parts] = nobodyReason!.match(/\d+/g)!.map(Number);
    expect(total).toBe(3);
    expect(parts.reduce((x, y) => x + y, 0)).toBe(total);
  });
});

it("the swap window says when the colleague has not agreed yet", async () => {
  const w = await fillWorld();
  for (const id of ["ann", "bea"]) w.person(id);
  w.unanswered(
    "s",
    [w.put("ann", day(4)), "ann"],
    [w.put("bea", day(5)), "bea"],
  );
  expect((await w.validate("s")).body.notAgreed.message).toBe(
    "bea Test has not agreed to this swap yet. It can be approved once bea accepts.",
  );
  const route = await import("@/app/api/swap-requests/[id]/route");
  await route.PUT(
    request("PUT", "/api/swap-requests/s", { action: "accept" }, NURSE("bea")),
    { params: Promise.resolve({ id: "s" }) },
  );
  const after = (await w.validate("s")).body;
  expect(after).toMatchObject({ valid: true });
  expect(after.notAgreed).toBeUndefined();
});
