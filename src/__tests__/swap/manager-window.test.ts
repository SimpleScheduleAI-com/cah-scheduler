/**
 * The manager's own swap window (founder, 2026-12-23): a swap needs both nurses.
 * "Swap with" offers only people who could make the swap, each nurse is told
 * when the manager records an agreement, and the counters count only what waits
 * for the manager. Real route handlers on a scratch database.
 */
import { describe, it, expect, vi } from "vitest";
import {
  NURSE,
  request,
  swapWorld,
  useSwapDatabase,
} from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

const MON = "2027-03-01";
const WED = "2027-03-03";
const FRI = "2027-03-05";

async function world() {
  const w = await swapWorld();
  // The shifts below lie inside their schedules' dates, as real ones do.
  w.db
    .update(w.schema.schedule)
    .set({ startDate: MON, endDate: "2027-03-28" })
    .run();
  w.person("ann", { crossTrainedUnits: ["ICU"] });
  w.person("bea", { crossTrainedUnits: ["ICU"] });
  const ann = w.give("ann", MON);
  const annIcu = w.give("ann", FRI, { scheduleId: "icu" });
  const colleagues = async (assignmentId: string) => {
    const route = await import("@/app/api/swap-colleagues/route");
    const res = await route.GET(
      request("GET", `/api/swap-colleagues?assignmentId=${assignmentId}`),
    );
    return { status: res.status, body: await res.json() };
  };
  const messages = (staffId: string) =>
    w
      .everything()
      .notifications.filter((n) => n.staffId === staffId)
      .map((n) => `${n.title} | ${n.body}`);
  return { ...w, ann, annIcu, colleagues, messages };
}

describe('"Swap with" in the manager\'s window', () => {
  it("lists only trained nurses of the role with a shift that could be swapped", async () => {
    const w = await world();
    const bea = w.give("bea", WED);
    // Not trained for the ICU; no shift at all; another role; inactive.
    w.person("cat");
    w.give("cat", WED);
    w.person("dee", { homeUnit: "ICU" });
    w.person("eva", { homeUnit: "ICU", role: "CNA" });
    w.give("eva", WED, { scheduleId: "icu" });
    w.person("fay", { homeUnit: "ICU", isActive: false });
    w.give("fay", WED, { scheduleId: "icu" });

    const { status, body } = await w.colleagues(w.annIcu);
    expect(status).toBe(200);
    expect(body.nobody).toBeNull();
    expect(body.colleagues).toEqual([{ staffId: "bea", assignmentIds: [bea] }]);
    // The Med-Surg shift: cat is trained for it.
    expect(
      (await w.colleagues(w.ann)).body.colleagues.map(
        (c: { staffId: string }) => c.staffId,
      ),
    ).toEqual(["bea", "cat"]);
  });

  it("leaves out shifts that are over, not hers any more, or in a unit the first nurse is not trained for", async () => {
    const w = await world();
    // Ann is free on Friday, hal's day.
    w.db
      .delete(w.schema.assignment)
      .where(w.eq(w.schema.assignment.id, w.annIcu))
      .run();
    w.person("gia", { homeUnit: "ICU", crossTrainedUnits: ["Med-Surg"] });
    w.person("hal");
    w.give("hal", WED);
    const only = w.give("hal", FRI);
    w.give("bea", "2020-01-06");
    w.give("bea", WED, { status: "called_out" });
    w.give("gia", WED, { scheduleId: "icu" });
    const halShift = w.assignmentRow(only).id;
    const { body } = await w.colleagues(halShift);
    // hal is trained for Med-Surg only, and gia's one shift is in the ICU.
    expect(body.colleagues).toEqual([
      { staffId: "ann", assignmentIds: [w.ann] },
    ]);
  });

  /** Another schedule of Med-Surg over the same dates, with bea on Wednesday. */
  const another = (
    w: Awaited<ReturnType<typeof world>>,
    id: string,
    status: "draft" | "published" | "archived",
    over: Record<string, unknown> = {},
  ) => {
    w.db
      .insert(w.schema.schedule)
      .values({
        id,
        name: id,
        startDate: MON,
        endDate: "2027-03-28",
        unit: "Med-Surg",
        status,
        createdAt: "2030-01-01 00:00:00",
        ...over,
      })
      .run();
    w.db
      .insert(w.schema.shift)
      .values({
        id: `${id}-${WED}`,
        scheduleId: id,
        shiftDefinitionId: "ms-day",
        date: WED,
      })
      .run();
    w.db
      .insert(w.schema.assignment)
      .values({
        id: `bea@${id}`,
        scheduleId: id,
        shiftId: `${id}-${WED}`,
        staffId: "bea",
      })
      .run();
  };

  it("a colleague counts only with a shift in the real schedule, and then her shifts are listed", async () => {
    const w = await world();
    another(w, "newer draft", "draft");
    another(w, "archived draft", "archived");
    another(w, "archived posted", "archived", {
      publishedAt: "2029-01-01T00:00:00.000Z",
    });
    w.db
      .update(w.schema.schedule)
      .set({ publishedAt: "2031-01-01T00:00:00.000Z" })
      .where(w.eq(w.schema.schedule.id, "ms"))
      .run();
    /** The second list of the window: the chosen colleague's shifts. */
    const shifts = async () => {
      const route = await import("@/app/api/assignments/route");
      const res = await route.GET(
        request("GET", "/api/assignments?staffId=bea"),
      );
      return ((await res.json()) as { id: string }[]).map((a) => a.id);
    };
    /** The nurse's own list on her phone. */
    const onHerPhone = async () => {
      const route = await import("@/app/api/my/swap-options/route");
      const res = await route.GET(
        request(
          "GET",
          `/api/my/swap-options?assignmentId=${w.ann}`,
          undefined,
          NURSE("ann"),
        ),
      );
      const list = (await res.json()) as {
        staffId: string;
        assignments: { assignmentId: string }[];
      }[];
      return (
        list
          .find((c) => c.staffId === "bea")
          ?.assignments.map((a) => a.assignmentId) ?? []
      );
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-02-20T18:00:00Z"));
    try {
      expect((await w.colleagues(w.ann)).body.colleagues).toEqual([]);
      expect(await shifts()).toEqual([]);
      expect(await onHerPhone()).toEqual([]);

      const bea = w.give("bea", WED);
      expect((await w.colleagues(w.ann)).body.colleagues).toEqual([
        { staffId: "bea", assignmentIds: [bea] },
      ]);
      expect(await shifts()).toEqual([bea]);
      expect(await onHerPhone()).toEqual([bea]);

      // Two posted: the one posted last is the real one, on every list. It
      // starts after ann's Monday, whose schedule stays the real one that day.
      another(w, "posted later", "published", {
        startDate: WED,
        publishedAt: "2032-01-01T00:00:00.000Z",
      });
      expect((await w.colleagues(w.ann)).body.colleagues).toEqual([
        { staffId: "bea", assignmentIds: ["bea@posted later"] },
      ]);
      expect(await shifts()).toEqual(["bea@posted later"]);
      expect(await onHerPhone()).toEqual(["bea@posted later"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("nobody works on under an archived schedule, also a posted one", async () => {
    const w = await world();
    w.db.delete(w.schema.assignment).run();
    w.db
      .update(w.schema.schedule)
      .set({ status: "archived", publishedAt: "2027-01-01T00:00:00.000Z" })
      .where(w.eq(w.schema.schedule.id, "ms"))
      .run();
    w.give("bea", WED);
    const icu = w.give("ann", FRI, { scheduleId: "icu" });
    expect((await w.colleagues(icu)).body.colleagues).toEqual([]);
    const route = await import("@/app/api/assignments/route");
    const res = await route.GET(request("GET", "/api/assignments?staffId=bea"));
    expect(await res.json()).toEqual([]);
  });

  it("says why nobody is listed", async () => {
    const w = await world();
    expect((await w.colleagues(w.annIcu)).body).toEqual({
      colleagues: [],
      nobody:
        "No RN trained for ICU has a coming shift that could be swapped for this one without breaking a rule.",
      canSignIn: [],
    });
    w.db
      .update(w.schema.staff)
      .set({ crossTrainedUnits: [] })
      .where(w.eq(w.schema.staff.id, "bea"))
      .run();
    expect((await w.colleagues(w.annIcu)).body.nobody).toBe(
      "No other RN is trained for ICU.",
    );
  });

  it("needs a shift that exists, and is not for nurses", async () => {
    const w = await world();
    expect((await w.colleagues("nope")).status).toBe(404);
    const { authorize } = await import("@/lib/auth/roles");
    expect(authorize("/api/swap-colleagues", "GET", "nurse")).toBe("deny");
  });
});

describe("a nurse is told when the manager records her agreement", () => {
  const TOLD_ANN =
    "Your manager recorded that you agreed to a swap | Your manager recorded that you agreed to swap Mon, Mar 1 (Day Shift, Med-Surg) for Wed, Mar 3 (Day Shift, Med-Surg) with bea Test. If you did not agree, tell your manager.";
  const TOLD_BEA =
    "Your manager recorded that you agreed to a swap | Your manager recorded that you agreed to swap Wed, Mar 3 (Day Shift, Med-Surg) for Mon, Mar 1 (Day Shift, Med-Surg) with ann Test. If you did not agree, tell your manager.";

  async function entered(bothAgreed: boolean) {
    const w = await world();
    const bea = w.give("bea", WED);
    const { body } = await w.create({
      requestingStaffId: "ann",
      requestingAssignmentId: w.ann,
      targetStaffId: "bea",
      targetAssignmentId: bea,
      bothAgreed,
    });
    const record = (staffId: string) =>
      w.decide(body.id, { action: "record-agreement", staffId });
    return { ...w, id: body.id as string, record };
  }

  it("with the tick: one message each", async () => {
    const w = await entered(true);
    expect(w.messages("ann")).toEqual([TOLD_ANN]);
    expect(w.messages("bea")).toEqual([TOLD_BEA]);
  });

  it("entered without it: each is asked, with both shifts in words", async () => {
    const w = await entered(false);
    expect(w.messages("bea")).toEqual([
      "Swap with ann Test: do you agree? | Mon, Mar 1 ↔ Wed, Mar 3. Your manager entered this swap.",
    ]);
    expect(w.messages("ann")).toEqual([
      "Swap with bea Test: do you agree? | Mon, Mar 1 ↔ Wed, Mar 3. Your manager entered this swap.",
    ]);
  });

  it("recorded later: the nurse it was recorded for, once", async () => {
    const w = await entered(false);
    w.db.delete(w.schema.notification).run();
    await w.record("bea");
    await w.record("bea");
    expect(w.messages("bea")).toEqual([TOLD_BEA]);
    await w.record("ann");
    expect(w.messages("ann").filter((m) => m === TOLD_ANN)).toHaveLength(1);
  });

  it("her own answer sends her nothing", async () => {
    const w = await entered(false);
    w.db.delete(w.schema.notification).run();
    await w.answer(w.id, "bea", "accept");
    expect(w.messages("bea")).toEqual([]);
  });
});

describe("an open request the manager logs in a nurse's name", () => {
  it("tells her at once, and only when the manager logged it", async () => {
    const w = await world();
    const own = { requestingStaffId: "ann", requestingAssignmentId: w.ann };
    expect((await w.create(own)).status).toBe(201);
    expect(w.messages("ann")).toEqual([
      "Your manager logged a swap request for you | Your manager logged a request to give away your shift on Mon, Mar 1 (Day Shift, Med-Surg). If you did not ask for this, tell your manager.",
    ]);
    const bea = w.give("bea", WED);
    const asked = await w.create({ requestingAssignmentId: bea }, NURSE("bea"));
    expect(asked.status).toBe(201);
    expect(w.messages("bea")).toEqual([]);
  });
});

describe("the dashboard and the menu count", () => {
  it("only swaps ready for the manager", async () => {
    const w = await world();
    const bea = w.give("bea", WED);
    w.unanswered("waits", [w.ann, "ann"], [bea, "bea"]);
    w.ask("agreed", [w.annIcu, "ann"], [bea, "bea"]);
    w.ask("open", [bea, "bea"]);
    w.ask("done", [w.ann, "ann"], undefined, "denied");
    const badge = await import("@/app/api/notifications/route");
    expect((await (await badge.GET()).json()).pendingSwapsCount).toBe(2);
    const dash = await import("@/app/api/dashboard/route");
    const res = await dash.GET(request("GET", "/api/dashboard"));
    expect((await res.json()).pendingSwapsCount).toBe(2);
  });
});
