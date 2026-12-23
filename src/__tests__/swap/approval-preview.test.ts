import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApprovalPreview } from "@/components/swaps/approval-preview";

const html = (openRequest: boolean, notes: string[] = []) =>
  renderToStaticMarkup(
    createElement(ApprovalPreview, {
      openRequest,
      effects: ["Ann takes the shift."],
      notes,
    }),
  );

describe("the swap approval window", () => {
  it("says who gets what, and shows notes only when there are any", () => {
    expect(html(false)).toContain("Ann takes the shift.");
    expect(html(false)).toContain("No safety rule is broken");
    expect(html(false)).not.toContain("Before you approve");
    expect(html(false, ["Ann would work 48 hours."])).toContain(
      "Ann would work 48 hours.",
    );
  });

  it("with a note to read, the heading does not say all is well", () => {
    const shown = html(false, [
      "Lou Test (Level 2) would have no Level 4 or above RN on this shift.",
    ]);
    expect(shown).toContain(
      "No rule blocks this swap, but read the note below",
    );
    expect(shown).not.toContain("No safety rule is broken");
    expect(shown).not.toContain("green");
  });

  it("never says an open swap passed the rules", () => {
    expect(html(true)).toContain("Nobody has taken this shift yet");
    expect(html(true)).not.toMatch(/no violations|no safety rule/i);
  });
});
