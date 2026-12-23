/** Raw error text stays in the server log (founder's list, item 129e). */
import { describe, it, expect, vi, afterEach } from "vitest";
import { plainError, plainStoredError } from "@/lib/plain-error";
import { request, swapWorld, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
afterEach(() => vi.restoreAllMocks());

describe("plainError", () => {
  it("answers with the sentence and logs the error itself", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = new Error("UNIQUE constraint failed: staff.id");
    expect(plainError("[import]", err, "Nothing was changed.")).toBe(
      "Nothing was changed.",
    );
    expect(log).toHaveBeenCalledWith("[import]", err);
  });

  it("replaces a stored raw error and keeps a plain sentence", () => {
    for (const raw of [
      "Error: x is undefined",
      "TypeError: Cannot read properties of undefined",
      "SqliteError: no such table",
    ])
      expect(plainStoredError(raw, "Try again.")).toBe("Try again.");
    expect(plainStoredError("This unit has no staff.", "Try again.")).toBe(
      "This unit has no staff.",
    );
    expect(plainStoredError(null, "Try again.")).toBeNull();
  });
});

describe("what reaches the screen", () => {
  it("the Excel import: a sentence, and nothing changed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const w = await swapWorld();
    const before = w.everything();
    const { POST } = await import("@/app/api/import/route");
    const broken = {
      formData: async () => {
        throw new TypeError("Failed to parse body as FormData.");
      },
    } as unknown as Request;
    const res = await POST(broken);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe(
      "The file could not be imported. Nothing was changed. Check that it is the filled template, saved as .xlsx, and try again.",
    );
    expect(w.everything()).toEqual(before);
  });

  it("a generation that failed: a sentence, for one unit and for all units", async () => {
    const w = await swapWorld();
    w.db.update(w.schema.schedule).set({ status: "draft" }).run();
    w.db
      .insert(w.schema.generationJob)
      .values({
        id: "job",
        scheduleId: "ms",
        status: "failed",
        error: "TypeError: Cannot read properties of undefined (reading 'id')",
      })
      .run();
    const SENTENCE =
      "The schedule could not be generated. Nothing was changed. Generate again.";
    const one = await import("@/app/api/scenarios/generate/status/route");
    const status = await one.GET(
      request("GET", "/api/scenarios/generate/status?jobId=job"),
    );
    expect((await status.json()).error).toBe(SENTENCE);
    const all = await import("@/app/api/scenarios/generate/group/route");
    const group = await all.GET(
      request("GET", "/api/scenarios/generate/group?scheduleId=ms"),
    );
    const { members } = await group.json();
    expect(
      members.find((m: { scheduleId: string }) => m.scheduleId === "ms").job
        .error,
    ).toBe(SENTENCE);
  });
});
