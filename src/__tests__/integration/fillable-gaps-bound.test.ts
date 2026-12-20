/**
 * Bound (1.27.0): when a build is finished, no staff place, charge duty or
 * supervisor duty is open that some person could legally take. Stress test K
 * seed 2 (ICU night of 2027-01-21) and B3 seed 1 (ICU night of 2027-01-22)
 * ended with a night without a charge nurse while a charge nurse was free and
 * legal for it: repair runs early, and the steps after it moved shifts
 * without refilling the place. Every build now ends with the final fill
 * (fillOpenGaps, repair.ts).
 *
 * The oracle here is NOT the fill: it reads the hard-rule gate
 * (passesHardRules) and the shared coverage and charge tests directly. For
 * every shift of the written schedule and of both stored options: a missing
 * charge nurse is fillable when a nurse on the shift may be charge (a flag)
 * or a free nurse who may be charge passes the hard rules (her own
 * days-in-a-row limit giving way, as repair's last resort allows); a missing
 * ICU/ER supervisor likewise; a short place when a free person who can fill
 * it passes the hard rules.
 *
 * Rosters: stress roster K (the default sample with two ICU and six
 * Med-Surg vacancies, the sample's agency charge nurses removed, a per-diem
 * and agency reserve, long leave of charge nurses; both units, two six-week periods back
 * to back, seed 2: the K case itself, which failed this bound before the
 * final fill), the short ICU of the charge-flag invariant (three charge-capable
 * staff RNs, two Level 3 agency RNs, every shift needing a charge nurse:
 * charge nights stay open truthfully) over four weeks, and the short
 * Med-Surg roster of mixed-roster-generation (two charge RNs) over four
 * weeks, seeds 1 to 3 each (the first two in fillable-rosters.ts).
 */
import { describe, it, expect, vi } from "vitest";
import {
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "./sample-harness";
import { runShortRoster } from "./short-roster-harness";
import { fillableAfterGeneration } from "./fillable-oracle";
import { D, generateIcu, rosterK } from "./fillable-rosters";

vi.setConfig({ testTimeout: 240_000 });

useScratchDatabase();

describe("bound: no open place, charge duty or supervisor duty a person could legally take is left after generation", () => {
  it("stress roster K, both units, two six-week periods, seed 2", async () => {
    const body = await importWorkbook(rosterK());
    const found: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      for (const [from, to] of [
        [0, 41],
        [42, 83],
      ]) {
        for (const unit of ["Med-Surg", "ICU"]) {
          const g = await generateForUnit(
            unit,
            2,
            { start: D(from), end: D(to) },
            body,
          );
          const r = await fillableAfterGeneration(g.scheduleId);
          expect(r.options.length).toBeGreaterThan(0);
          found.push(
            ...r.written.map((f) => `${unit} ${D(from)} written: ${f}`),
            ...r.options.flatMap((o) =>
              o.fillable.map((f) => `${unit} ${D(from)} ${o.name}: ${f}`),
            ),
          );
        }
      }
    } finally {
      log.mockRestore();
    }
    expect(found).toEqual([]);
  });

  for (const seed of [1, 2, 3]) {
    it(`short ICU, four weeks, seed ${seed}`, async () => {
      const id = await generateIcu(seed);
      const r = await fillableAfterGeneration(id);
      expect(r.options.length).toBeGreaterThan(0);
      expect(r.written).toEqual([]);
      for (const o of r.options) expect(o.fillable, o.name).toEqual([]);
    });

    it(`short Med-Surg roster, four weeks, seed ${seed}`, async () => {
      await runShortRoster(seed, 4);
      const r = await fillableAfterGeneration("sch1");
      expect(r.options.length).toBeGreaterThan(0);
      expect(r.written).toEqual([]);
      for (const o of r.options) expect(o.fillable, o.name).toEqual([]);
    });
  }
});
