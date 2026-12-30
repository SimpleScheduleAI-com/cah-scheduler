/**
 * What the per-diem line on an option card counts: shifts per-diem nurses work
 * in the option's own stored rows, and the hours regular nurses are short of
 * contract by the count of the schedule page. Scratch database.
 */
import { expect, it } from "vitest";
import { fairnessFigures } from "@/lib/scenarios/fairness-order";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { request } from "../helpers/swap-world";

setUpLeaveDatabase();

it("each option's own rows are counted, against the schedule page's contract hours", async () => {
  const w = await leaveWorld();
  w.person("becky");
  w.person("pat", { employmentType: "per_diem" });
  w.person("quinn", { employmentType: "per_diem" });
  w.person("robin", { employmentType: "per_diem" });
  // Offered: in the schedule's days twice, before and after them not counted.
  w.db
    .insert(w.schema.prnAvailability)
    .values({
      staffId: "quinn",
      scheduleId: "ms",
      availableDates: ["2026-02-01", "2026-03-10", "2026-03-27", "2026-05-01"],
    })
    .run();
  w.work("becky", "2026-03-10");
  // The contract hours are for the days from the first shift to the last.
  w.work("pat", "2026-03-02");
  w.work("pat", "2026-03-27");
  const rows = w.db
    .select()
    .from(w.schema.assignment)
    .where(w.eq(w.schema.assignment.scheduleId, "ms"))
    .all();
  const add = (name: string, assignmentSnapshot: typeof rows) =>
    w.db
      .insert(w.schema.scenario)
      .values({
        scheduleId: "ms",
        name,
        status: "draft",
        // With figures it is not an option from before the two-card design.
        fairnessFigures: fairnessFigures([], new Map()),
        hardViolations: [],
        softViolations: [],
        assignmentSnapshot,
      })
      .run();
  add("Fairness Optimized", rows);
  add(
    "Cost Optimized",
    rows.filter((r) => r.staffId !== "pat"),
  );
  const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
  const { hoursAgainstContract } =
    await import("@/lib/staffing/hours-against-contract");
  const short = hoursAgainstContract(buildSchedulerContext("ms"), rows)
    .filter((r) => r.difference < 0)
    .reduce((sum, r) => sum - r.difference, 0);
  expect(short).toBeGreaterThan(0);

  const { GET } = await import("@/app/api/scenarios/route");
  const body = await (
    await GET(request("GET", "/api/scenarios?scheduleId=ms"))
  ).json();
  const said = Object.fromEntries(
    body.map((s: { name: string; perDiemLine: string }) => [
      s.name,
      s.perDiemLine,
    ]),
  );
  expect(said).toEqual({
    "Fairness Optimized": "Per-diem: 2 shifts",
    "Cost Optimized": `Per-diem: none used. Regular nurses are ${Math.round(short)} hours under contract in all.`,
  });
  // Every per-diem nurse of the unit is listed, without a shift too.
  const nurses = (name: string) =>
    body
      .find((s: { name: string }) => s.name === name)
      .perDiemNurses.map(
        (n: { shifts: number; daysOffered: number }) =>
          `${n.shifts} of ${n.daysOffered}`,
      );
  expect(nurses("Fairness Optimized")).toEqual(["2 of 0", "0 of 2", "0 of 0"]);
  expect(nurses("Cost Optimized")).toEqual(["0 of 0", "0 of 2", "0 of 0"]);
});
