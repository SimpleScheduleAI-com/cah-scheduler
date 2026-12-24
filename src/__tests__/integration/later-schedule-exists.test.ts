/**
 * An earlier schedule made when the next one already exists (1.37.0). What the
 * manager reads of it looks back only, but the generator counts the weekends of
 * the next schedule, so that it does not build a run of weekends into it.
 *
 * Until 1.37.3 it saw the first of those weekends and not the second, and this
 * test allowed one nurse with three in a row across the join, because the build
 * could not see her (seeds 1 to 3 had one each). It now reads all of them, and
 * none is left here. That is what these seeds achieve, not a promise for every
 * one: the rule stays soft, and a run nothing breaks is counted and named.
 * The sample hospital, real jobs, scratch database.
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
  it.each([1, 2, 3])("builds no run into it (seed %i)", async (seed) => {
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
    expect(across).toEqual([]);

    // Its cards say so: nobody over, and no line about a run into the next one
    // (history/look-back-only.test.ts has the line when there is one).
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
    expect(card.runsIntoNextLine).toBeNull();
  });
});
