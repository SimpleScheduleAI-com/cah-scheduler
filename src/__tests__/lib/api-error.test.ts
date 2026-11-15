import { describe, it, expect } from "vitest";
import { errorTextFrom } from "@/lib/api-error";

describe("errorTextFrom", () => {
  it("returns the API's error text when there is one", () => {
    expect(errorTextFrom({ error: "No shifts." }, "Generic.")).toBe(
      "No shifts.",
    );
  });

  it("falls back when the body has no usable error", () => {
    expect(errorTextFrom(null, "Generic.")).toBe("Generic.");
    expect(errorTextFrom({}, "Generic.")).toBe("Generic.");
    expect(errorTextFrom({ error: "" }, "Generic.")).toBe("Generic.");
    expect(errorTextFrom({ error: 5 }, "Generic.")).toBe("Generic.");
    expect(errorTextFrom("oops", "Generic.")).toBe("Generic.");
  });
});
