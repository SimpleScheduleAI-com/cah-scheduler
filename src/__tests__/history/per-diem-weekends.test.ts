/**
 * The line that names per-diem nurses with more weekends than a regular nurse may
 * work (1.41.2), as the option card and the leader summary get it from their
 * routes. March 2026 has four weekends; the unit allows a regular nurse 2 of
 * them, and 2 in a row. Scratch database.
 */
import { describe, expect, it, vi } from "vitest";
import { fairnessFigures } from "@/lib/scenarios/fairness-order";
import { perDiemWeekendsLine } from "@/lib/scenarios/variant-wording";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { request } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

const OFFERED = "Per-diem nurses work the days they offered: ";

async function world() {
  const w = await leaveWorld();
  const { db, schema, eq } = w;
  const beside = (id: string, startDate: string, endDate: string) => {
    w.addSchedule(id, "draft");
    db.update(schema.schedule)
      .set({ startDate, endDate })
      .where(eq(schema.schedule.id, id))
      .run();
  };
  beside("February", "2026-02-02", "2026-03-01");
  beside("April", "2026-03-30", "2026-04-26");
  w.addShift("2026-03-02", "ms-day", "ms");
  w.addShift("2026-03-29", "ms-day", "ms");
  w.person("ann", { employmentType: "per_diem" });
  w.person("bea", { employmentType: "per_diem" });
  /** The line on the card of an option with the schedule's shifts, and on the leader summary. */
  const lines = async () => {
    db.delete(schema.scenario).run();
    db.insert(schema.scenario)
      .values({
        scheduleId: "ms",
        name: "Fairness Optimized",
        fairnessFigures: fairnessFigures([], new Map()),
        assignmentSnapshot: db
          .select()
          .from(schema.assignment)
          .where(eq(schema.assignment.scheduleId, "ms"))
          .all()
          .map((a) => ({
            shiftId: a.shiftId,
            staffId: a.staffId,
            isChargeNurse: false,
            isOvertime: false,
          })),
      })
      .run();
    const cards = await import("@/app/api/scenarios/route");
    const [card] = await (
      await cards.GET(request("GET", "/api/scenarios?scheduleId=ms"))
    ).json();
    const { loadLeaderSummary } = await import("@/lib/leader/leader-summary");
    const leader = loadLeaderSummary("2026-03-02_2026-03-29").units.find(
      (u) => u.schedule?.id === "ms",
    )!.fairness!;
    return {
      card: card.perDiemWeekendsLine as string | null,
      leader: leader.perDiemWeekends,
      regular: [...leader.inARow.names, ...leader.overLimit.names],
    };
  };
  return { ...w, lines };
}

const both = (line: string | null) => ({
  card: line,
  leader: line,
  regular: [],
});

describe("per-diem nurses with more weekends than a regular nurse may work", () => {
  it("no line within the unit's numbers", async () => {
    const w = await world();
    for (const d of ["2026-03-07", "2026-03-14", "2026-03-15"])
      w.work("ann", d);
    expect(await w.lines()).toEqual(both(null));
  });

  it("a run that began in an earlier schedule", async () => {
    const w = await world();
    w.work("ann", "2026-02-28", "February");
    w.work("ann", "2026-03-08");
    w.work("ann", "2026-03-14");
    expect(await w.lines()).toEqual(
      both(
        `${OFFERED}ann Test works 3 weekends in a row, earlier schedules counted.`,
      ),
    );
  });

  it("over the number for the period, none too many in a row", async () => {
    const w = await world();
    for (const d of ["2026-03-07", "2026-03-14", "2026-03-28"])
      w.work("ann", d);
    expect(await w.lines()).toEqual(
      both(`${OFFERED}ann Test works 3 of the 4 weekends in this period.`),
    );
  });

  it("both, for one nurse and for another; a regular and an agency nurse are not in it", async () => {
    const w = await world();
    w.person("cora");
    w.person("dee", { employmentType: "agency" });
    w.work("ann", "2026-02-28", "February");
    for (const who of ["ann", "bea", "cora", "dee"])
      for (const d of ["2026-03-07", "2026-03-14", "2026-03-21"])
        w.work(who, d);
    const { regular, ...said } = await w.lines();
    const line = `${OFFERED}ann Test works 4 weekends in a row, earlier schedules counted, and 3 of the 4 weekends in this period; bea Test works 3 weekends in a row and 3 of the 4 weekends in this period.`;
    expect(said).toEqual({ card: line, leader: line });
    expect(regular).toEqual(["cora Test", "cora Test"]);
  });

  it("a run into the schedule that follows: on the card, as for regular nurses; the leader page looks back only", async () => {
    const w = await world();
    for (const d of ["2026-03-21", "2026-03-28"]) w.work("ann", d);
    w.work("ann", "2026-04-04", "April");
    expect(await w.lines()).toEqual({
      ...both(null),
      card: `${OFFERED}ann Test works 3 weekends in a row, the schedule that follows ("April") counted.`,
    });
  });

  it("in words: a run through the schedules on both sides", () => {
    expect(
      perDiemWeekendsLine([
        {
          name: "Ann Lee",
          run: { count: 7, earlier: true, into: ["April", "May"] },
          period: { worked: 4, of: 4 },
        },
      ]),
    ).toBe(
      `${OFFERED}Ann Lee works 7 weekends in a row, earlier schedules and the schedules that follow ("April" and "May") counted, and 4 of the 4 weekends in this period.`,
    );
  });
});
