/**
 * What the Open Shifts page says about a request comes from one live check
 * (browser re-test of 1.32.11, X1): the window said "replacement candidates
 * found" above "None of your staff can take this shift", and a cancelled row
 * still recommended a nurse who was on leave.
 */
import { describe, expect, it, vi } from "vitest";
import { coverageAnswer, coverageReason } from "@/lib/coverage/request-view";
import { day, fillWorld } from "../helpers/fill-world";
import { useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

describe("why the request was made", () => {
  it.each(["replacement candidates found", "no candidates available"])(
    'leaves out the "%s" saved when it was made',
    (stored) => {
      expect(
        coverageReason("leave_approved", `Leave approved - ${stored}`),
      ).toBe("Leave approved");
    },
  );

  it("keeps a note, and has words for a reason without one", () => {
    expect(coverageReason("other", "Sent to another unit")).toBe(
      "Sent to another unit",
    );
    expect(coverageReason("schedule_change", null)).toBe("Schedule change");
    // Written by an approved open swap before the wording changed.
    const swap = "Open swap request approved";
    expect(
      coverageReason("schedule_change", `${swap} — original notes: none`),
    ).toBe(swap);
    expect(
      coverageReason("schedule_change", `${swap} — original notes: my son`),
    ).toBe(`${swap}. Note: my son`);
    expect(coverageReason("leave_approved", "[PRACTICE]")).toBe(
      "Leave approved",
    );
  });
});

describe("the answer for a request", () => {
  const ann = { staffId: "ann", staffName: "Ann Lee" };
  const agency = { staffId: "agency", staffName: "External Agency" };
  const answer = (over: Partial<Parameters<typeof coverageAnswer>[0]>) =>
    coverageAnswer({
      status: "pending_approval",
      recommendations: [ann, agency],
      ...over,
    });

  it("open: the best of the own staff, or why nobody can, never both", () => {
    expect(answer({})).toEqual({ candidate: ann, line: null });
    const nobodyReason = "None of your staff can take this shift.";
    expect(answer({ recommendations: [agency], nobodyReason })).toEqual({
      candidate: null,
      line: nobodyReason,
    });
  });

  it("open, and the check failed: says so", () => {
    expect(answer({ recommendations: [], notChecked: true })).toEqual({
      candidate: null,
      line: "The app could not check who can take this shift. Reload the page.",
    });
  });

  it("closed: what happened, not a recommendation", () => {
    expect(answer({ status: "filled", filledByName: "Bea Hill" })).toEqual({
      candidate: null,
      line: "Filled by Bea Hill",
    });
    expect(answer({ status: "filled" }).line).toBe("Filled");
    expect(answer({ status: "cancelled" })).toEqual({
      candidate: null,
      line: "Nobody was assigned",
    });
  });
});

describe("the list the page reads", () => {
  async function world() {
    const w = await fillWorld();
    for (const id of ["out", "ann", "bea"]) w.person(id);
    const id = w.openShiftRow(w.put("out", day(4)));
    // As leave approval saved it, before Ann's own leave.
    w.db
      .update(w.schema.openShift)
      .set({
        reasonDetail: "Leave approved - replacement candidates found",
        recommendations: [
          {
            staffId: "ann",
            staffName: "ann Test",
            source: "overtime",
            reasons: [],
            score: 1,
            isOvertime: false,
            hoursThisWeek: 0,
          },
        ],
      })
      .run();
    const row = async () => {
      const { GET } = await import("@/app/api/open-shifts/route");
      const [r] = await (await GET()).json();
      return r;
    };
    const leave = (staffId: string) =>
      w.db
        .insert(w.schema.staffLeave)
        .values({
          staffId,
          leaveType: "vacation",
          startDate: day(4),
          endDate: day(4),
          status: "approved",
        })
        .run();
    return { ...w, id, row, leave };
  }

  it("a cancelled request recommends nobody", async () => {
    const w = await world();
    w.leave("ann");
    await w.putOpenShift(w.id, { action: "cancel" });
    const row = await w.row();
    expect(row.recommendations).toEqual([]);
    expect(coverageAnswer(row).line).toBe("Nobody was assigned");
  });

  it("a filled one names who took it", async () => {
    const w = await world();
    expect((await w.fillBy("approve", w.id, "bea")).status).toBe(200);
    const row = await w.row();
    expect(row.recommendations).toEqual([]);
    expect(coverageAnswer(row)).toEqual({
      candidate: null,
      line: "Filled by bea Test",
    });
  });

  it("an open one nobody can take gives only the reason; a raised hand that no longer fits says so", async () => {
    const w = await world();
    w.db
      .insert(w.schema.openShiftInterest)
      .values([
        { openShiftId: w.id, staffId: "ann" },
        { openShiftId: w.id, staffId: "bea" },
      ])
      .run();
    w.leave("ann");
    const hands = (r: { interests: { staffId: string; canTake: boolean }[] }) =>
      Object.fromEntries(r.interests.map((i) => [i.staffId, i.canTake]));
    const one = await w.row();
    expect(coverageAnswer(one).candidate).toMatchObject({ staffId: "bea" });
    expect(hands(one)).toEqual({ ann: false, bea: true });

    w.leave("bea");
    const none = await w.row();
    expect(coverageAnswer(none)).toEqual({
      candidate: null,
      line: expect.stringContaining("None of your staff can take this shift."),
    });
    expect(hands(none)).toEqual({ ann: false, bea: false });
  });

  it("the check failing shows no saved list", async () => {
    const w = await world();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.doMock("@/lib/coverage/find-candidates", () => ({
      findCandidatesForShift: () => Promise.reject(new Error("no")),
    }));
    vi.resetModules();
    try {
      const { GET } = await import("@/app/api/open-shifts/route");
      const [row] = await (await GET()).json();
      expect(row).toMatchObject({ recommendations: [], notChecked: true });
      expect(coverageAnswer(row).candidate).toBeNull();
    } finally {
      vi.doUnmock("@/lib/coverage/find-candidates");
      errors.mockRestore();
    }
  });
});
