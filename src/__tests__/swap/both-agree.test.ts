/**
 * "Swap should only happen when both the staff who are swapping shifts with each
 * other agree" (founder, 2026-12-23). A directed swap is approved only with both
 * nurses' agreement on record: her own request and her own answer. "No need for
 * nurse manager to do it" (founder, 2026-12-24): since 1.37.1 nobody asks or
 * agrees in her place. Real route handlers on a scratch database.
 */
import { describe, it, expect, vi } from "vitest";
import { NOBODY_AGREED_NOTE } from "@/lib/swap/swap-agreement";
import { NURSE, swapWorld, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

const MON = "2026-03-02";
const WED = "2026-03-04";
const FRI = "2026-03-06";

const BEA_WAITS =
  "bea Test has not agreed to this swap yet. It can be approved once bea accepts.";
const BOTH_WAIT =
  "ann Test and bea Test have not agreed to this swap yet. It can be approved once both accept.";

const ANSWER_REFUSED =
  "Only the nurse can answer a swap request, signed in on their own page.";
/** Everybody who is not a nurse in a session of her own. */
const NOT_A_NURSE: [string, Record<string, string>][] = [
  ["the open manager pages", {}],
  ["a manager's session", { "x-user-role": "manager" }],
  [
    "a manager's session with a staff record",
    { "x-user-role": "manager", "x-staff-id": "bea" },
  ],
];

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
    expect((await w.record(body.id, "bea")).status).toBe(403);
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

describe.each(NOT_A_NURSE)("%s cannot act in a nurse's place", (_n, as) => {
  it("cannot ask for a swap or give a shift away for her", async () => {
    const w = await world();
    const before = w.everything();
    const open = {
      requestingStaffId: "ann",
      requestingAssignmentId: w.ann,
    };
    for (const body of [w.body, { ...w.body, bothAgreed: true }, open]) {
      const res = await w.create(body, as);
      expect(res.status).toBe(403);
      expect(res.body.error).toBe(
        "Only the nurse can ask for a swap, signed in on their own page.",
      );
    }
    expect(w.everything()).toEqual(before);
  });

  it("cannot answer for her, and the swap still cannot be approved", async () => {
    const w = await world();
    w.unanswered("s", [w.ann, "ann"], [w.bea, "bea"]);
    const before = w.everything();
    for (const action of [
      "record-agreement",
      "accept",
      "decline",
      "withdraw",
    ]) {
      const res = await w.decide("s", { action, staffId: "bea" }, as);
      expect(res.status).toBe(403);
      expect(res.body.error).toBe(ANSWER_REFUSED);
    }
    // An answer sent along with a decision is no way round it.
    const both = { action: "accept", staffId: "bea", status: "approved" };
    expect((await w.decide("s", both, as)).status).toBe(403);
    expect((await w.decide("s", { status: "approved" }, as)).status).toBe(409);
    expect(w.everything()).toEqual(before);
  });

  it("approves, denies and deletes as before", async () => {
    const w = await world();
    w.ask("agreed", [w.ann, "ann"], [w.bea, "bea"]);
    w.unanswered("waits", [w.cat, "cat"], [w.bea, "bea"]);
    w.unanswered("gone", [w.cat, "cat"], [w.ann, "ann"]);
    const { DELETE } = await import("@/app/api/swap-requests/[id]/route");
    const del = await DELETE(
      new Request("http://localhost/api/swap-requests/gone", { headers: as }),
      { params: Promise.resolve({ id: "gone" }) },
    );
    expect(del.status).toBe(200);
    expect(w.swapRow("gone")).toBeUndefined();
    expect((await w.decide("waits", { status: "denied" }, as)).status).toBe(
      200,
    );
    expect((await w.decide("agreed", { status: "approved" }, as)).status).toBe(
      200,
    );
    expect(w.assignmentRow(w.ann).staffId).toBe("bea");
  });
});

describe("an edit by the manager", () => {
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

describe("a swap a manager entered before 1.37.1", () => {
  /** As the old window saved it: neither nurse has agreed. */
  async function old() {
    const w = await world();
    w.ask("s", [w.ann, "ann"], [w.bea, "bea"], "pending", NOBODY_AGREED_NOTE);
    return w;
  }

  it("waits for both; each answers on her own page, then it can be approved", async () => {
    const w = await old();
    const refused = await w.approve("s");
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe(BOTH_WAIT);

    expect((await w.answer("s", "bea", "accept")).status).toBe(200);
    expect(
      w.everything().notifications.find((n) => n.type === "swap_response")
        ?.body,
    ).toBe("Accepted. The swap still needs your answer.");
    expect((await w.approve("s")).body.error).toBe(
      "ann Test has not agreed to this swap yet. It can be approved once ann accepts.",
    );
    expect((await w.answer("s", "ann", "accept")).status).toBe(200);
    // Her own answers are logged under their names, and tell nobody else.
    expect(w.auditOf("s").map((a) => a.performedBy)).toEqual([
      "bea Test",
      "ann Test",
    ]);
    expect(w.told("bea")).toEqual([]);
    expect((await w.approve("s")).status).toBe(200);
  });

  it("the nurse it was entered for can decline it; her colleague is told", async () => {
    const w = await old();
    expect((await w.answer("s", "ann", "decline")).status).toBe(200);
    expect(w.swapRow("s")).toMatchObject({
      status: "denied",
      denialReason: "ann Test declined the swap",
    });
    expect(w.told("bea")).toEqual(["Swap request closed"]);
    expect((await w.approve("s")).status).toBe(409);
  });

  it("can be denied while it waits", async () => {
    const w = await old();
    expect((await w.deny("s")).status).toBe(200);
    expect(w.swapRow("s").status).toBe("denied");
  });

  it("with both agreements recorded then, it can be approved now", async () => {
    const w = await world();
    w.ask(
      "s",
      [w.ann, "ann"],
      [w.bea, "bea"],
      "pending",
      "Accepted by target nurse bea Test on 2026-03-01\nAccepted by requesting nurse ann Test on 2026-03-01",
    );
    expect((await w.approve("s")).status).toBe(200);
    expect(w.assignmentRow(w.ann).staffId).toBe("bea");
  });
});

describe("an open swap needs only the nurse's own request", () => {
  it("nobody else is asked or told, and it can be approved", async () => {
    const w = await world();
    const { status, body } = await w.create(
      { requestingAssignmentId: w.ann },
      NURSE("ann"),
    );
    expect(status).toBe(201);
    expect(w.everything().notifications).toEqual([]);
    expect((await w.validate(body.id)).body).toMatchObject({ valid: true });
    expect((await w.approve(body.id)).status).toBe(200);
    expect(w.assignmentRow(w.ann).status).toBe("swapped");
  });
});
