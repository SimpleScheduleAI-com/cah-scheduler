import { describe, it, expect } from "vitest";
import { makeNeed } from "./context";

describe("makeNeed", () => {
  it("is typed when any role place is typed, even with any-role places beside them", () => {
    expect(makeNeed(2, 1, 1, 1).typed).toBe(true);
    expect(makeNeed(2, 1, 1).typed).toBe(true);
  });

  it("is untyped when only any-role places exist", () => {
    expect(makeNeed(0, 0, 0, 3).typed).toBe(false);
  });

  it("takes an explicit typed flag over the default", () => {
    expect(makeNeed(2, 0, 0, 0, false).typed).toBe(false);
    expect(makeNeed(0, 0, 0, 2, true).typed).toBe(true);
  });
});
