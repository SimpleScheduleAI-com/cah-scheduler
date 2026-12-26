/**
 * A saved option holds the nurses as they were when it was made. Applying it
 * after a leave was approved put the nurse back on her leave days (before
 * 1.32.5); the draft then could not be posted. Those places are now left open
 * and the answer says so.
 */
import { describe, expect, it, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { request } from "../helpers/swap-world";
import { leftOpenForLeaveSentence } from "@/lib/scenarios/variants";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

/** A draft with a saved option: away on 9, 10, 11, 12 March, ann on the 10th. */
async function world() {
  const w = await leaveWorld();
  for (const id of ["away", "ann"]) w.person(id);
  // Only one posted schedule per unit and period, so the ready-made one goes.
  w.db.update(w.schema.schedule).set({ status: "archived" }).run();
  w.addSchedule("draft", "draft");
  w.db
    .insert(w.schema.rule)
    .values({
      name: "Staff On Leave",
      ruleType: "hard",
      category: "staffing",
      parameters: { evaluator: "staff-on-leave" },
    })
    .run();
  const rows = [
    ...[9, 10, 11, 12].map((d) => ["away", day(d)] as const),
    ["ann", day(10)] as const,
  ];
  for (const [staffId, date] of rows) w.work(staffId, date, "draft");
  w.db
    .insert(w.schema.scenario)
    .values({
      id: "option",
      scheduleId: "draft",
      name: "Cost Optimized",
      assignmentSnapshot: rows.map(([staffId, date]) => ({
        staffId,
        shiftId: w.addShift(date, "ms-day", "draft"),
        isChargeNurse: false,
        isOvertime: staffId === "away" && date === day(12),
      })),
      status: "draft",
    })
    .run();
  const apply = async () => {
    const route = await import("@/app/api/scenarios/[id]/route");
    const res = await route.PUT(
      request("PUT", "/api/scenarios/option", { action: "apply" }),
      ctx("option"),
    );
    return { status: res.status, body: await res.json() };
  };
  const post = async () => {
    const route = await import("@/app/api/schedules/[id]/route");
    const res = await route.PUT(
      request("PUT", "/api/schedules/draft", {
        status: "published",
        reason: "Posting with open places",
      }),
      ctx("draft"),
    );
    return { status: res.status, body: await res.json() };
  };
  const working = () =>
    w.db
      .select()
      .from(w.schema.assignment)
      .where(w.eq(w.schema.assignment.scheduleId, "draft"))
      .all()
      .filter((a) => a.status === "assigned")
      .map((a) => ({
        who: `${a.staffId} ${a.shiftId.slice(-2)}`,
        overtime: a.isOvertime,
      }))
      .sort((a, b) => a.who.localeCompare(b.who));
  return { ...w, apply, post, working };
}

describe("applying a saved option after a leave was approved", () => {
  it("leaves her leave days open, says how many, and the draft can be posted", async () => {
    const w = await world();
    await w.approve(w.leave("away", day(10), day(11)));
    const { status, body } = await w.apply();
    expect(status).toBe(200);
    expect(body).toEqual({
      success: true,
      assignmentsApplied: 3,
      complianceIssues: 0,
      openGaps: 0,
      leftOpenForLeave: 2,
      leftOpenReason:
        "2 shifts were left open: leave was approved after this option was made.",
    });
    // 24 hours are left of her 48, so the 12th is no longer overtime.
    expect(w.working()).toEqual([
      { who: "ann 10", overtime: false },
      { who: "away 09", overtime: false },
      { who: "away 12", overtime: false },
    ]);
    const [audit] = w.audits("scenario_applied");
    expect(audit.description).toMatch(
      / of 3 assignments changed( \(\d+ before\))?\. 2 shifts were left open/,
    );
    expect(audit.newState).toMatchObject({
      assignmentCount: 3,
      leftOpenForLeave: 2,
    });
    expect((await w.post()).status).toBe(200);
  });

  it("the first and last leave day count; waiting and denied leave do not", async () => {
    const w = await world();
    w.leave("away", day(12), day(20), { status: "approved" });
    w.leave("away", day(9), day(9), { id: "p", status: "pending" });
    w.leave("ann", day(10), day(10), { id: "d", status: "denied" });
    expect((await w.apply()).body.leftOpenForLeave).toBe(1);
    expect(w.working().map((a) => a.who)).toEqual([
      "ann 10",
      "away 09",
      "away 10",
      "away 11",
    ]);
  });

  it("without leave nothing is left open", async () => {
    const w = await world();
    const { body } = await w.apply();
    expect(body).toMatchObject({
      assignmentsApplied: 5,
      leftOpenForLeave: 0,
      leftOpenReason: null,
    });
    expect(w.audits("scenario_applied")[0].description).toMatch(
      / of 5 assignments changed/,
    );
  });

  it("a draft that does hold her on a leave day is refused at posting", async () => {
    const w = await world();
    w.leave("away", day(10), day(11), { status: "approved" });
    const { status, body } = await w.post();
    expect(status).toBe(422);
    expect(body.error).toContain("Staff On Leave");
  });

  it("the sentence", () => {
    expect(leftOpenForLeaveSentence(0)).toBeNull();
    expect(leftOpenForLeaveSentence(1)).toBe(
      "1 shift was left open: leave was approved after this option was made.",
    );
  });
});
