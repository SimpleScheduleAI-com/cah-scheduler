/**
 * An earlier schedule made when the next one already exists (1.37.0). What the
 * manager reads of it looks back only, but the generator still counts the
 * weekends of the next schedule, so that it does not build a run of weekends
 * into it. The numbers are those of the version before the figures looked back
 * only; that change once let the picks use the look-back figures, and four
 * nurses worked three weekends in a row across the join where one had. The
 * sample hospital, real jobs, scratch database.
 */
import { describe, expect, it, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "./sample-harness";

vi.setConfig({ testTimeout: 300_000 });
useScratchDatabase();

const DECEMBER = { start: "2026-11-30", end: "2026-12-27" };
const NOVEMBER = { start: "2026-11-02", end: "2026-11-29" };

describe("an earlier schedule generated when a later one exists", () => {
  it("builds no more runs into it than before", async () => {
    const seed = 1;
    const today = new Date("2026-10-20T15:00:00Z");
    vi.setSystemTime(today);
    const body = await importWorkbook(buildSampleWorkbook(today));
    const later = await generateForUnit("Med-Surg", seed, DECEMBER, body);
    const earlier = await generateForUnit("Med-Surg", seed, NOVEMBER, body);

    const { longestRunByStaff } =
      await import("@/lib/engine/scheduler/weekend-run-facts");
    const dates = (g: typeof later) =>
      g.working.map((a) => ({
        staffId: a.staffId,
        date: g.ctx.shiftMap.get(a.shiftId)!.date,
      }));
    const across = [
      ...longestRunByStaff(
        dates(earlier),
        dates(later),
        (id) => earlier.staffById.get(id)!.employmentType !== "agency",
      ).entries(),
    ]
      .filter(([, r]) => r.weekends.length > 2 && r.elsewhere.length > 0)
      .map(([id]) => {
        const s = earlier.staffById.get(id)!;
        return `${s.firstName} ${s.lastName}`;
      });
    expect(across.length).toBeLessThanOrEqual(1);

    // Its cards say so: the headline looks back, the line names the run.
    const cards = await import("@/app/api/scenarios/route");
    const [card] = (
      await (
        await cards.GET(
          new Request(
            `http://localhost/api/scenarios?scheduleId=${earlier.scheduleId}`,
          ),
        )
      ).json()
    ).filter((c: { name: string }) => c.name === "Fairness Optimized");
    expect(card.fairnessFigures.weekendRuns.over).toEqual([]);
    expect(card.runsIntoNextLine).toContain(across[0]);
  });
});
