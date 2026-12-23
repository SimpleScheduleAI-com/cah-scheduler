/** 100% means every place is filled (1.33.2): 251 of 252 read "100%". */
import { describe, expect, it } from "vitest";
import { filledPercent, wholePercent } from "@/lib/staffing/percent";

describe("filledPercent", () => {
  it("is 100 only when every place is filled, else rounded down", () => {
    expect(filledPercent(252, 252)).toBe(100);
    expect(filledPercent(251, 252)).toBe(99);
    expect(filledPercent(99_999, 100_000)).toBe(99);
    expect(filledPercent(1, 3)).toBe(33);
    expect(filledPercent(2, 3)).toBe(66);
    expect(filledPercent(0, 5)).toBe(0);
    expect(filledPercent(0, 0)).toBe(0);
  });
  it("a whole percent is not lost to float noise", () => {
    for (let n = 0; n <= 100; n++) {
      expect(filledPercent(n, 100)).toBe(n);
      expect(wholePercent(n / 100)).toBe(n);
    }
  });
});
