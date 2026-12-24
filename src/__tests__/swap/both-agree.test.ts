/**
 * "Swap should only happen when both the staff who are swapping shifts with each
 * other agree" (founder, 2026-12-23). A directed swap is approved only with both
 * nurses' agreement on record: her own request, her own answer, or the manager's
 * record that she said so. Real route handlers on a scratch database.
 */
import { describe, it, expect, vi } from "vitest";
import { useSwapClock } from "../helpers/swap-flow";
import { NURSE, swapWorld, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
// The shifts are in March 2026: a swap of one that is over is refused (1.37.3).
useSwapClock();

const MON = "2026-03-02";
const WED = "2026-03-04";
const FRI = "2026-03-06";

const BEA_WAITS =
  "bea Test has not agreed to this swap yet. It can be approved once bea accepts.";
const BOTH_WAIT =
  "ann Test and bea Test have not agreed to this swap yet. It can be approved once both accept.";

async function world() {
  const w = await swapWorld();
  for (const n of ["ann", "bea", "cat"]) w.person(n);
  const ann = w.give("ann", MON);
  const bea = w.give("bea", WED);
  const cat = w.give("cat", FRI);
  const body = {
    requestingStaffId: "ann",
    requestingAssignmentId: ann,
    targetStaffId: "bea",
    targetAssignmentId: bea,
  };
  const record = (id: string, staffId: string, headers = {}) =>
    w.decide(id, { action: "record-agreement", staffId }, headers);
  /** Titles of the messages one nurse has. */
  const told = (staffId: string) =>
    w
      .everything()
      .notifications.filter((n) => n.staffId === staffId)
      .map((n) => n.title);
  return { ...w, ann, bea, cat, body, record, told };
}

describe("a nurse asks a colleague", () => {
  it("cannot be approved before the colleague agrees, and nothing is written", async () => {
    const w = await world();
    const { body } = await w.create(w.body, NURSE("ann"));
    const before = w.everything();
    const res = await w.approve(body.id);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(BEA_WAITS);
    expect(w.everything()).toEqual(before);
  });

  it("the window gives the approval's sentence, and what the rules say", async () => {
    const w = await world();
    w.unanswered("s", [w.ann, "ann"], [w.bea, "bea"]);
    const { body } = await w.validate("s");
    expect(body).toMatchObject({
      valid: false,
      violations: [],
      notAgreed: {
        message: (await w.approve("s")).body.error,
        waitingFor: [{ staffId: "bea", name: "bea Test" }],
      },
    });
    expect(body.effects).toHaveLength(2);
  });

  it("the window lists broken rules too, so the nurses can be told early", async () => {
    const w = await world();
    w.person("lou", { role: "LPN" });
    const lou = w.give("lou", "2026-03-10");
    w.unanswered("s", [w.ann, "ann"], [lou, "lou"]);
    const { body } = await w.validate("s");
    expect(body.valid).toBe(false);
    expect(body.violations[0].ruleId).toBe("role-compatibility");
    expect(body.notAgreed.waitingFor[0].staffId).toBe("lou");
    // The approval stops at the missing agreement.
    expect((await w.approve("s")).status).toBe(409);
  });

  it("is approved once she accepts; each message is sent once", async () => {
    const w = await world();
    const { body } = await w.create(w.body, NURSE("ann"));
    expect(w.told("bea")).toEqual(["Swap request from ann Test"]);
    expect(w.told("ann")).toEqual([]);
    expect((await w.answer(body.id, "bea", "accept")).status).toBe(200);
    const once = w.everything();
    // A second tap changes nothing and tells nobody again.
    expect((await w.answer(body.id, "bea", "accept")).status).toBe(200);
    expect(w.everything()).toEqual(once);
    expect(w.told("ann")).toEqual(["bea Test accepted your swap"]);

    expect((await w.validate(body.id)).body).toMatchObject({ valid: true });
    expect((await w.approve(body.id)).status).toBe(200);
    expect(w.assignmentRow(w.ann).staffId).toBe("bea");
    expect(w.assignmentRow(w.bea).staffId).toBe("ann");
    // The record of who agreed stays on the approved request.
    expect(w.swapRow(body.id).validationNotes).toMatch(
      /^Accepted by target nurse bea Test on /,
    );
  });

  it("is closed when she declines, and cannot be approved", async () => {
    const w = await world();
    const { body } = await w.create(w.body, NURSE("ann"));
    expect((await w.answer(body.id, "bea", "decline")).status).toBe(200);
    expect(w.swapRow(body.id)).toMatchObject({
      status: "denied",
      denialReason: "bea Test declined the swap",
    });
    expect(w.told("ann")).toEqual(["bea Test declined your swap"]);
    const before = w.everything();
    expect((await w.approve(body.id)).status).toBe(409);
    expect((await w.record(body.id, "bea")).status).toBe(409);
    expect((await w.answer(body.id, "bea", "accept")).status).toBe(403);
    expect(w.everything()).toEqual(before);
  });

  it("she can take her yes back until the manager decides", async () => {
    const w = await world();
    w.ask("s", [w.ann, "ann"], [w.bea, "bea"]);
    expect((await w.answer("s", "bea", "decline")).status).toBe(200);
    expect((await w.approve("s")).status).toBe(409);
  });

  it("her request cannot claim that both agreed", async () => {
    const w = await world();
    const { body } = await w.create(
      { ...w.body, bothAgreed: true },
      NURSE("ann"),
    );
    expect((await w.approve(body.id)).status).toBe(409);
  });

  it("her request is logged under her name", async () => {
    const w = await world();
    const { body } = await w.create(w.body, NURSE("ann"));
    expect(w.auditOf(body.id).map((a) => a.performedBy)).toEqual(["ann Test"]);
  });
});

describe("who may answer", () => {
  it.each([
    ["the nurse who asked", "ann"],
    ["a nurse the request does not name", "cat"],
  ])("%s cannot accept or decline it", async (_name, who) => {
    const w = await world();
    const { body } = await w.create(w.body, NURSE("ann"));
    const before = w.everything();
    for (const action of ["accept", "decline"] as const)
      expect((await w.answer(body.id, who, action)).status).toBe(403);
    expect(w.everything()).toEqual(before);
  });

  it.each(["ann", "bea", "cat"])(
    "%s cannot record an agreement on someone's behalf",
    async (who) => {
      const w = await world();
      w.unanswered("s", [w.ann, "ann"], [w.bea, "bea"]);
      const before = w.everything();
      expect((await w.record("s", "bea", NURSE(who))).status).toBe(403);
      expect(w.everything()).toEqual(before);
    },
  );
});

describe("the manager records that a nurse agreed", () => {
  it("stores what her own yes stores, says who recorded it, and does not approve", async () => {
    const w = await world();
    w.unanswered("s", [w.ann, "ann"], [w.bea, "bea"]);
    expect((await w.record("s", "bea")).status).toBe(200);
    const recorded = w.swapRow("s");
    expect(recorded.status).toBe("pending");
    expect(w.assignmentRow(w.ann).staffId).toBe("ann");

    const audit = w.auditOf("s");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      performedBy: "nurse_manager",
      description:
        "Nurse manager recorded that bea Test agreed to this swap, on behalf of bea Test",
    });
    expect(w.told("ann")).toEqual(["bea Test accepted your swap"]);

    // Again: nothing more is written.
    const once = w.everything();
    expect((await w.record("s", "bea")).status).toBe(200);
    expect(w.everything()).toEqual(once);

    w.unanswered("own", [w.cat, "cat"], [w.bea, "bea"]);
    await w.answer("own", "bea", "accept");
    expect(w.swapRow("own").validationNotes).toBe(recorded.validationNotes);

    expect((await w.approve("s")).status).toBe(200);
    expect(w.assignmentRow(w.ann).staffId).toBe("bea");
  });

  it("refuses a nurse the request does not name, an open request, and one out of date", async () => {
    const w = await world();
    w.unanswered("s", [w.ann, "ann"], [w.bea, "bea"]);
    w.ask("open", [w.ann, "ann"]);
    let before = w.everything();
    expect((await w.record("s", "cat")).status).toBe(400);
    expect((await w.record("open", "ann")).status).toBe(400);
    expect(w.everything()).toEqual(before);

    w.db
      .update(w.schema.assignment)
      .set({ staffId: "cat" })
      .where(w.eq(w.schema.assignment.id, w.bea))
      .run();
    before = w.everything();
    expect((await w.record("s", "bea")).status).toBe(409);
    expect(w.everything()).toEqual(before);
  });

  it("an edit of a waiting request cannot write an agreement or name other shifts", async () => {
    const w = await world();
    w.ask("agreed", [w.ann, "ann"], [w.bea, "bea"]);
    w.unanswered("s", [w.ann, "ann"], [w.bea, "bea"]);
    await w.decide("s", {
      status: "pending",
      notes: "call me",
      validationNotes: "Accepted by target nurse bea Test on 2026-03-01",
    });
    expect(w.swapRow("s").notes).toBe("call me");
    expect((await w.approve("s")).status).toBe(409);
    const before = w.everything();
    const res = await w.decide("agreed", {
      status: "pending",
      targetStaffId: "cat",
      targetAssignmentId: w.cat,
    });
    expect(res.status).toBe(409);
    expect(w.everything()).toEqual(before);
  });
});

describe("a swap the manager enters for two nurses", () => {
  it("without the tick it waits for both, and both are asked", async () => {
    const w = await world();
    const { status, body } = await w.create(w.body);
    expect(status).toBe(201);
    expect(w.told("ann")).toEqual(["Swap with bea Test: do you agree?"]);
    expect(w.told("bea")).toEqual(["Swap with ann Test: do you agree?"]);
    const refused = await w.approve(body.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe(BOTH_WAIT);

    expect((await w.answer(body.id, "bea", "accept")).status).toBe(200);
    expect(
      w.everything().notifications.find((n) => n.type === "swap_response")
        ?.body,
    ).toBe("Accepted. The swap still needs your answer.");
    expect((await w.approve(body.id)).body.error).toBe(
      "ann Test has not agreed to this swap yet. It can be approved once ann accepts.",
    );
    expect((await w.answer(body.id, "ann", "accept")).status).toBe(200);
    expect((await w.approve(body.id)).status).toBe(200);
  });

  it("the manager can record both answers, one at a time", async () => {
    const w = await world();
    const { body } = await w.create(w.body);
    await w.record(body.id, "ann");
    expect((await w.approve(body.id)).body.error).toBe(BEA_WAITS);
    await w.record(body.id, "bea");
    expect((await w.approve(body.id)).status).toBe(200);
  });

  it("the nurse it was entered for can decline it; her colleague is told", async () => {
    const w = await world();
    const { body } = await w.create(w.body);
    expect((await w.answer(body.id, "ann", "decline")).status).toBe(200);
    expect(w.swapRow(body.id)).toMatchObject({
      status: "denied",
      denialReason: "ann Test declined the swap",
    });
    expect(w.told("bea")).toEqual([
      "Swap with ann Test: do you agree?",
      "Swap request closed",
    ]);
    expect((await w.approve(body.id)).status).toBe(409);
  });

  it("with the tick it can be approved, and the log names the manager", async () => {
    const w = await world();
    const { body } = await w.create({ ...w.body, bothAgreed: true });
    expect(
      w.auditOf(body.id).map((a) => [a.performedBy, a.description]),
    ).toContainEqual([
      "nurse_manager",
      "Nurse manager recorded that both ann Test and bea Test agreed to this swap",
    ]);
    // The words: manager-window.test.ts.
    for (const nurse of ["ann", "bea"])
      expect(w.told(nurse)).toEqual([
        "Your manager recorded that you agreed to a swap",
      ]);
    expect((await w.approve(body.id)).status).toBe(200);
  });

  it("only a real tick counts", async () => {
    const w = await world();
    const { body } = await w.create({ ...w.body, bothAgreed: "no" });
    expect((await w.approve(body.id)).status).toBe(409);
  });
});

describe("an open swap needs only the nurse's own request", () => {
  it.each([
    // Nobody asks for her agreement, but she hears that it was logged.
    ["entered by the manager", {}, ["ann"]],
    ["asked by the nurse", NURSE("ann"), []],
  ])("%s", async (_name, headers, told) => {
    const w = await world();
    const { body } = await w.create(
      { requestingStaffId: "ann", requestingAssignmentId: w.ann },
      headers,
    );
    expect(w.everything().notifications.map((n) => n.staffId)).toEqual(told);
    expect((await w.validate(body.id)).body).toMatchObject({ valid: true });
    expect((await w.approve(body.id)).status).toBe(200);
    expect(w.assignmentRow(w.ann).status).toBe("swapped");
  });
});
