/**
 * Who holds a shift is asked again when a swap is approved. A waiting request
 * stores the holders at the time it was made; approving two requests for the
 * same shift used to take it from the nurse who had just received it.
 * Real route handlers on a scratch database.
 */
import { describe, it, expect, vi } from "vitest";
import { swapWorld, useSwapDatabase, NURSE } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

const MON = "2026-03-02";
const WED = "2026-03-04";
const FRI = "2026-03-06";
const NEXT_MON = "2026-03-09";

/** Ann, Bea and Cat, one day shift each. */
async function threeNurses() {
  const w = await swapWorld();
  for (const n of ["ann", "bea", "cat"]) w.person(n);
  const ann = w.give("ann", MON);
  const bea = w.give("bea", WED);
  const cat = w.give("cat", FRI);
  return { ...w, ann, bea, cat };
}

describe("approving a swap whose shift changed hands", () => {
  it("two requests for one shift: the first approval stands, the second is refused", async () => {
    const w = await threeNurses();
    w.ask("ab", [w.ann, "ann"], [w.bea, "bea"]);
    w.ask("ac", [w.ann, "ann"], [w.cat, "cat"]);

    expect((await w.approve("ab")).status).toBe(200);
    const after = w.everything();
    expect((await w.approve("ac")).status).toBe(409);

    expect(w.everything()).toEqual(after);
    expect(w.assignmentRow(w.ann).staffId).toBe("bea");
    expect(w.assignmentRow(w.bea).staffId).toBe("ann");
    expect(w.assignmentRow(w.cat).staffId).toBe("cat");
  });

  it("a waiting request left behind by another change is refused, names the shift and the nurse, and changes nothing", async () => {
    const w = await threeNurses();
    w.db
      .insert(w.schema.publicHoliday)
      .values({ name: "Test Holiday", date: MON, year: 2026 })
      .run();
    w.ask("ac", [w.ann, "ann"], [w.cat, "cat"]);
    w.db
      .update(w.schema.assignment)
      .set({ staffId: "bea", isOvertime: true })
      .where(w.eq(w.schema.assignment.id, w.ann))
      .run();
    const before = w.everything();

    const res = await w.approve("ac");
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(
      `This swap can no longer be approved: the shift on ${MON} is no longer assigned to ann Test. Deny this request.`,
    );
    expect(w.everything()).toEqual(before);
  });

  it("is refused when the colleague's shift is the one that changed hands", async () => {
    const w = await threeNurses();
    w.ask("ab", [w.ann, "ann"], [w.bea, "bea"]);
    w.db
      .update(w.schema.assignment)
      .set({ staffId: "cat" })
      .where(w.eq(w.schema.assignment.id, w.bea))
      .run();
    const before = w.everything();
    const res = await w.approve("ab");
    expect(res.status).toBe(409);
    expect(res.body.error).toContain(`${WED} is no longer assigned to bea`);
    expect(w.everything()).toEqual(before);
  });

  it.each(["called_out", "cancelled", "swapped"] as const)(
    "is refused when a shift is %s",
    async (status) => {
      const w = await threeNurses();
      w.ask("ab", [w.ann, "ann"], [w.bea, "bea"]);
      w.db
        .update(w.schema.assignment)
        .set({ status })
        .where(w.eq(w.schema.assignment.id, w.bea))
        .run();
      const before = w.everything();
      const res = await w.approve("ab");
      expect(res.status).toBe(409);
      expect(res.body.error).toContain("no longer active");
      expect(w.everything()).toEqual(before);
    },
  );

  it("an open swap is refused too, and posts nothing", async () => {
    const w = await threeNurses();
    w.ask("open", [w.ann, "ann"]);
    w.db
      .update(w.schema.assignment)
      .set({ staffId: "bea" })
      .where(w.eq(w.schema.assignment.id, w.ann))
      .run();
    const before = w.everything();
    const res = await w.approve("open");
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("no longer assigned to ann Test");
    expect(w.everything()).toEqual(before);
  });

  it("an open swap whose shift changes hands DURING the candidate search is refused", async () => {
    const w = await threeNurses();
    w.ask("open", [w.ann, "ann"]);
    const finder = await import("@/lib/coverage/find-candidates");
    let before: ReturnType<typeof w.everything> | undefined;
    const spy = vi
      .spyOn(finder, "findCandidatesForShift")
      .mockImplementation(async () => {
        w.db
          .update(w.schema.assignment)
          .set({ staffId: "bea" })
          .where(w.eq(w.schema.assignment.id, w.ann))
          .run();
        before = w.everything();
        return { candidates: [], escalationStepsChecked: [] };
      });
    const res = await w.approve("open");
    spy.mockRestore();
    expect(before).toBeDefined();
    expect(res.status).toBe(409);
    expect(w.everything()).toEqual(before);
  });

  it("the swap and the request's own status are saved together", async () => {
    const w = await threeNurses();
    w.ask("ab", [w.ann, "ann"], [w.bea, "bea"]);
    const { sql } = await import("drizzle-orm");
    w.db.run(
      sql`CREATE TRIGGER no_approval BEFORE UPDATE OF status ON shift_swap_request WHEN NEW.status = 'approved' BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
    );
    const before = w.everything();
    await expect(w.approve("ab")).rejects.toThrow();
    expect(w.everything()).toEqual(before);
  });
});

describe("a decided request is final", () => {
  it.each([
    ["denied", "approved"],
    ["cancelled", "approved"],
    ["approved", "approved"],
    ["approved", "denied"],
    ["denied", "denied"],
    ["denied", "pending"],
  ] as const)("a %s request cannot become %s", async (from, to) => {
    const w = await threeNurses();
    w.ask("ab", [w.ann, "ann"], [w.bea, "bea"], from);
    const before = w.everything();
    const res = await w.decide("ab", { status: to });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(
      `This swap request was already ${from}, so it cannot be changed.`,
    );
    expect(w.everything()).toEqual(before);
  });

  it("a waiting request can still be denied, and both nurses are told", async () => {
    const w = await threeNurses();
    w.ask("ab", [w.ann, "ann"], [w.bea, "bea"]);
    expect((await w.deny("ab")).status).toBe(200);
    expect(w.swapRow("ab").status).toBe("denied");
    expect(
      w
        .everything()
        .notifications.map((n) => n.staffId)
        .sort(),
    ).toEqual(["ann", "bea"]);
  });

  it("a stale request can be denied (the way out the message gives)", async () => {
    const w = await threeNurses();
    w.ask("ab", [w.ann, "ann"], [w.bea, "bea"]);
    w.db
      .update(w.schema.assignment)
      .set({ staffId: "cat" })
      .where(w.eq(w.schema.assignment.id, w.bea))
      .run();
    expect((await w.deny("ab")).status).toBe(200);
  });
});

describe("one waiting request per shift given up", () => {
  const REFUSAL = {
    error:
      "There is already a swap request waiting for this shift. It must be approved or denied before a new one can be made.",
  };
  const directed = {
    requestingStaffId: "ann",
    requestingAssignmentId: `ann-${MON}`,
    targetStaffId: "cat",
    targetAssignmentId: `cat-${FRI}`,
  };
  const open = {
    requestingStaffId: "ann",
    requestingAssignmentId: `ann-${MON}`,
  };

  it.each([
    ["a directed request from the manager's dialog", directed, {}],
    ["an open request from the manager's dialog", open, {}],
    ["a directed request from the nurse page", directed, NURSE("ann")],
    ["an open request from the nurse page", open, NURSE("ann")],
  ])("refuses %s when one is waiting", async (_name, body, headers) => {
    const w = await threeNurses();
    w.ask("ab", [w.ann, "ann"], [w.bea, "bea"]);
    const before = w.everything();
    const res = await w.create(body, headers);
    expect(res.status).toBe(409);
    expect(res.body).toEqual(REFUSAL);
    expect(w.everything()).toEqual(before);
  });

  it("accepts a new request once the earlier one was denied", async () => {
    const w = await threeNurses();
    w.ask("ab", [w.ann, "ann"], [w.bea, "bea"], "denied");
    expect((await w.create(directed)).status).toBe(201);
  });

  it("accepts a request for a colleague's shift that another request also asks for", async () => {
    const w = await threeNurses();
    w.ask("bc", [w.bea, "bea"], [w.cat, "cat"]);
    expect((await w.create(directed)).status).toBe(201);
  });
});

describe("approving a swap voids the other requests for its shifts", () => {
  it("on either shift and either side, with a reason and an audit entry; others wait on", async () => {
    const w = await threeNurses();
    w.person("dee");
    w.person("eve");
    const dee = w.give("dee", NEXT_MON);
    const eve = w.give("eve", "2026-03-11");
    w.ask("ab", [w.ann, "ann"], [w.bea, "bea"]);
    w.ask("sameRequester", [w.ann, "ann"], [w.cat, "cat"]);
    w.ask("asksForAnns", [w.cat, "cat"], [w.ann, "ann"]);
    w.ask("beasOpen", [w.bea, "bea"]);
    w.ask("asksForBeas", [dee, "dee"], [w.bea, "bea"]);
    w.ask("unrelated", [dee, "dee"], [eve, "eve"]);
    w.ask("old", [w.ann, "ann"], [eve, "eve"], "cancelled");

    expect((await w.approve("ab")).status).toBe(200);

    for (const id of [
      "sameRequester",
      "asksForAnns",
      "beasOpen",
      "asksForBeas",
    ]) {
      expect(w.swapRow(id)).toMatchObject({
        status: "denied",
        denialReason: "Another swap for this shift was approved.",
        reviewedBy: "system",
      });
      expect(
        w.auditOf(id).map((r) => [r.entityType, r.action, r.performedBy]),
      ).toEqual([["swap_request", "swap_denied", "system"]]);
    }
    expect(w.swapRow("ab").status).toBe("approved");
    expect(w.swapRow("unrelated").status).toBe("pending");
    expect(w.auditOf("unrelated")).toEqual([]);
    expect(w.swapRow("old").status).toBe("cancelled");
  });

  it("an approved open swap voids the others too", async () => {
    const w = await threeNurses();
    w.ask("open", [w.ann, "ann"]);
    w.ask("asksForAnns", [w.cat, "cat"], [w.ann, "ann"]);
    w.ask("unrelated", [w.bea, "bea"], [w.cat, "cat"]);
    expect((await w.approve("open")).status).toBe(200);
    expect(w.assignmentRow(w.ann).status).toBe("swapped");
    expect(w.swapRow("open").status).toBe("approved");
    expect(w.swapRow("asksForAnns").status).toBe("denied");
    expect(w.swapRow("unrelated").status).toBe("pending");
  });
});

describe("the check before approval (validate)", () => {
  it.each([
    ["directed", true],
    ["open", false],
  ])("reports a stale %s request as a violation", async (_kind, isDirected) => {
    const w = await threeNurses();
    w.ask("s", [w.ann, "ann"], isDirected ? [w.bea, "bea"] : undefined);
    expect((await w.validate("s")).body).toMatchObject({
      valid: true,
      violations: [],
    });
    w.db
      .update(w.schema.assignment)
      .set({ staffId: "cat" })
      .where(w.eq(w.schema.assignment.id, w.ann))
      .run();
    const res = await w.validate("s");
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(false);
    expect(res.body.violations).toEqual([
      {
        staffId: "ann",
        staffName: "ann Test",
        ruleId: "request-out-of-date",
        severity: "hard",
        description: `This swap can no longer be approved: the shift on ${MON} is no longer assigned to ann Test. Deny this request.`,
      },
    ]);
  });

  it("reports a request that was already decided", async () => {
    const w = await threeNurses();
    w.ask("s", [w.ann, "ann"], [w.bea, "bea"], "denied");
    const { body } = await w.validate("s");
    expect(body.valid).toBe(false);
    expect(body.violations[0].description).toContain("already denied");
  });
});

describe("a PRN nurse takes a shift only on a date she offered", () => {
  /** Ann (full time, Monday) and Pam (Wednesday) want to trade. */
  async function withPam(
    employmentType: "per_diem" | "agency",
    offered: string[][],
  ) {
    const w = await swapWorld();
    w.person("ann");
    w.person("pam", { employmentType });
    const ann = w.give("ann", MON);
    const pam = w.give("pam", WED);
    offered.forEach((availableDates, i) =>
      w.db
        .insert(w.schema.prnAvailability)
        .values({
          staffId: "pam",
          scheduleId: i === 0 ? "ms" : "icu",
          availableDates,
        })
        .run(),
    );
    w.ask("s", [ann, "ann"], [pam, "pam"]);
    return { ...w, ann, pam };
  }

  it.each([
    ["she offered other dates", [[WED, FRI]]],
    ["she offered nothing", []],
  ])("refused when %s", async (_name, offered) => {
    const w = await withPam("per_diem", offered);
    const violation = {
      staffId: "pam",
      staffName: "pam Test",
      ruleId: "prn-availability",
      severity: "hard",
      description: `pam Test is PRN and has not offered ${MON} as an available date.`,
    };
    expect((await w.validate("s")).body).toEqual({
      valid: false,
      violations: [violation],
    });
    const before = w.everything();
    const res = await w.approve("s");
    expect(res.status).toBe(422);
    expect(res.body.violations).toEqual([violation]);
    expect(w.everything()).toEqual(before);
  });

  it("allowed when she offered the date, in any of her submissions", async () => {
    const w = await withPam("per_diem", [[WED], [MON]]);
    expect((await w.validate("s")).body.valid).toBe(true);
    expect((await w.approve("s")).status).toBe(200);
    expect(w.assignmentRow(w.ann).staffId).toBe("pam");
  });

  it("also checked when she is the one asking", async () => {
    const w = await withPam("per_diem", [[WED]]);
    w.ask("t", [w.pam, "pam"], [w.ann, "ann"]);
    expect((await w.approve("t")).status).toBe(422);
  });

  it("agency staff are not subject to it", async () => {
    const w = await withPam("agency", []);
    expect((await w.validate("s")).body.valid).toBe(true);
    expect((await w.approve("s")).status).toBe(200);
  });
});
