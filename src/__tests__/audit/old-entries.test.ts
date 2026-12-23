/**
 * Entries an older version saved with record numbers and codes (founder's list,
 * item 129k) read in plain words wherever the change log is shown. The stored
 * entry stays as it is.
 */
import { describe, it, expect, vi } from "vitest";
import { entryWords } from "@/lib/audit/words";
import { denialNotes } from "@/lib/swap/swap-agreement";
import { request, swapWorld, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

const NURSE_ID = "0b0c7c3e-3f6e-4c55-9b0f-2f3d8f1f0a01";
const GONE_ID = "ffffffff-3f6e-4c55-9b0f-2f3d8f1f0a02";

describe("the change log", () => {
  it("shows names, shifts, words and dates for old entries", async () => {
    const w = await swapWorld();
    w.person(NURSE_ID, { firstName: "Ana", lastName: "Reyes" });
    w.give(NURSE_ID, "2027-01-08");
    const texts = [
      `Callout created due to approved leave for staff ${NURSE_ID}, shift on 2027-01-08`,
      "Coverage request created for shift on 2027-01-08. Found 0 candidate(s). Status: pending_approval",
      `Open swap approved for staff ${NURSE_ID} — coverage request created for shift ms-2027-01-08`,
      `Open shift filled by staff ${GONE_ID}`,
    ];
    for (const [i, description] of texts.entries())
      w.db
        .insert(w.schema.exceptionLog)
        .values({
          entityType: "open_shift",
          entityId: "o",
          action: "updated",
          description,
          performedBy: "nurse_manager",
          createdAt: `2027-01-0${9 - i}T10:00:00Z`,
        })
        .run();
    const stored = w.everything().audit;

    const plain = [
      "Callout created due to approved leave for Ana Reyes, shift on Fri, Jan 8, 2027",
      "Coverage request created for shift on Fri, Jan 8, 2027. Found 0 candidate(s). Status: pending approval",
      "Open swap approved for Ana Reyes — coverage request created for Day Shift, Med-Surg on Fri, Jan 8, 2027",
      "Open shift filled by a former staff member",
    ];
    const shown = (rows: { description: string }[]) =>
      rows.map((r) => r.description);
    const audit = await import("@/app/api/audit/route");
    const history = await audit.GET(
      request("GET", "/api/audit?entityType=open_shift&entityId=o"),
    );
    expect(shown(await history.json())).toEqual(plain);
    const dash = await import("@/app/api/dashboard/route");
    const body = await (
      await dash.GET(request("GET", "/api/dashboard"))
    ).json();
    expect(shown(body.recentAudit)).toEqual(plain);
    expect(w.everything().audit).toEqual(stored);
  });

  it("leaves names, addresses and numbers alone", () => {
    const text =
      "Ana_Marie on_site@example.org, 2027-01-08T10:00:00Z, 12-hour, no-show";
    expect(entryWords(text, () => undefined)).toBe(text);
  });
});

describe("the rules a denied swap would break", () => {
  const RULES = [
    "ann Test would have only 6 hours of rest before this shift (10 needed).",
    "bea Test is not trained for ICU and cannot take this shift.",
  ];
  it("are sentences one after the other", () => {
    expect(denialNotes(RULES.map((description) => ({ description })))).toBe(
      RULES.join(" "),
    );
  });
  it("an old entry with a semicolon after the full stop reads the same", () => {
    expect(entryWords(RULES.join("; "), () => undefined)).toBe(RULES.join(" "));
    expect(entryWords(`${RULES[0]};`, () => undefined)).toBe(RULES[0]);
  });
});
