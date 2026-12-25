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
import { laterSchedulesLine } from "@/lib/scenarios/variant-wording";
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
    const fairnessCard = async (id = earlier.scheduleId) =>
      (
        await (
          await cards.GET(
            new Request(`http://localhost/api/scenarios?scheduleId=${id}`),
          )
        ).json()
      ).find((c: { name: string }) => c.name === "Fairness Optimized");
    const card = await fairnessCard();
    expect(card.fairnessFigures.weekendRuns.over).toEqual([]);
    expect(card.runsIntoNextLine).toBeNull();
    // It names the one that was there when it was made (1.41.1), and the one
    // made first names none.
    expect(laterSchedulesLine(card.fairnessFigures.history)).toBe(
      "Made with a later schedule in view: Six-week test, Med-Surg (draft). The options were compared with its weekends counted, so the result can differ from a run without it.",
    );
    expect(
      laterSchedulesLine(
        (await fairnessCard(later.scheduleId)).fairnessFigures.history,
      ),
    ).toBeNull();

    // And they name a run as soon as there is one: a nurse with the last two
    // weekends of November is put on the first of December by hand.
    const works = (g: typeof later, staffId: string, dates: string[]) =>
      g.working.some(
        (a) =>
          a.staffId === staffId &&
          dates.includes(g.ctx.shiftMap.get(a.shiftId)!.date),
      );
    const nurse = [...earlier.staffById.values()].find(
      (s) =>
        s.employmentType !== "agency" &&
        !s.weekendExempt &&
        works(earlier, s.id, ["2026-11-21", "2026-11-22"]) &&
        works(earlier, s.id, ["2026-11-28", "2026-11-29"]) &&
        !works(later, s.id, ["2026-12-05", "2026-12-06"]),
    )!;
    const [saturday] = [...later.ctx.shiftMap.values()].filter(
      (s) => s.date === "2026-12-05",
    );
    const { db } = await import("@/db");
    const { assignment } = await import("@/db/schema");
    db.insert(assignment)
      .values({
        shiftId: saturday.id,
        staffId: nurse.id,
        scheduleId: later.scheduleId,
      })
      .run();
    const after = await fairnessCard();
    expect(after.runsIntoNextLine).toContain(
      `${nurse.firstName} ${nurse.lastName}`,
    );
    expect(after.fairnessFigures.weekendRuns.over).toEqual([]);
  });
});
