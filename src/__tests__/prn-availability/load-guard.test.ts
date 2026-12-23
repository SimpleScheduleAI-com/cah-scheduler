/**
 * The nurse's page and the manager's dialog may save only after the saved days
 * were read. A save replaces everything, so saving from an empty calendar after
 * a failed load would drop every day she had offered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadAvailabilityRows,
  maySaveAvailability,
} from "@/lib/prn-availability-load";

describe("maySaveAvailability", () => {
  it.each([
    ["loading", false],
    ["failed", false],
    ["loaded", true],
  ] as const)("load %s: %s", (load, allowed) => {
    expect(
      maySaveAvailability({ load, staffId: "pam", submitting: false }),
    ).toBe(allowed);
  });

  it("needs a nurse, and no save already under way", () => {
    const load = "loaded";
    expect(maySaveAvailability({ load, staffId: "", submitting: false })).toBe(
      false,
    );
    expect(
      maySaveAvailability({ load, staffId: null, submitting: false }),
    ).toBe(false);
    expect(
      maySaveAvailability({ load, staffId: "pam", submitting: true }),
    ).toBe(false);
  });
});

describe("loadAvailabilityRows", () => {
  const answer = (body: unknown, status = 200) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(body), { status })),
    );
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("gives the rows; an empty list is a successful load", async () => {
    answer([{ staffId: "pam" }]);
    expect(await loadAvailabilityRows()).toEqual([{ staffId: "pam" }]);
    answer([]);
    expect(await loadAvailabilityRows("pam")).toEqual([]);
  });

  it.each([
    ["an error answer", { error: "unauthorized" }, 401],
    ["a server error", {}, 500],
    ["an answer that is not a list", { error: "odd" }, 200],
  ])("throws on %s, never an empty list", async (_n, body, status) => {
    answer(body, status);
    const failed = expect(loadAvailabilityRows()).rejects.toThrow();
    await vi.runAllTimersAsync();
    await failed;
  });

  it("throws when the network is down", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const failed = expect(loadAvailabilityRows()).rejects.toThrow();
    await vi.runAllTimersAsync();
    await failed;
  });
});
