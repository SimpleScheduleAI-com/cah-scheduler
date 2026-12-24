/**
 * Rule texts name days like every page does, "Sat, Mar 7" (1.37.0): whatever a
 * rule writes, `evaluate` gives it in words, so the rule problems window, the
 * option cards and the publish window need nothing of their own.
 */
import { describe, expect, it, vi } from "vitest";
import { day, fillWorld } from "../helpers/fill-world";
import { everyRule } from "../helpers/every-rule";
import { useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

describe("the texts of broken rules", () => {
  it("hold no stored date, hard or soft, and a run of days reads as a range", async () => {
    const w = await fillWorld();
    await everyRule(w);
    w.person("ann", { weekendExempt: true });
    w.person("prn", { employmentType: "per_diem" });
    for (const d of [2, 3, 4, 5, 6, 7]) w.put("ann", day(d));
    w.put("ann", day(8), "ms-night");
    w.put("prn", day(9));
    w.addShift(day(10));
    const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
    const { hardViolations, softViolations } = evaluateSchedule("ms");
    const texts = [...hardViolations, ...softViolations].map(
      (v) => v.description,
    );
    expect(texts.length).toBeGreaterThan(5);
    expect(texts.filter((t) => /\d{4}-\d{2}-\d{2}/.test(t))).toEqual([]);
    expect(texts.join("\n")).toContain("on Tue, Mar 10");
    expect(texts.join("\n")).toMatch(/\(Mon, Mar 2 – \w{3}, Mar \d+\)/);
  });
});
