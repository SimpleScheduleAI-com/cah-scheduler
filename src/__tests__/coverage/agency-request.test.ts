/**
 * What the Open Shifts page tells the manager to ask an agency for: the role of
 * the place, the unit, and a charge nurse when the place held the charge duty.
 */
import { describe, expect, it, vi } from "vitest";
import { useSwapDatabase } from "../helpers/swap-world";
import { day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

async function listFor(
  leaver: Record<string, unknown>,
  { def = "ms-day", charge = false } = {},
) {
  const w = await fillWorld();
  w.person("out", leaver);
  const place = w.put("out", day(4), def, { isChargeNurse: charge });
  const { shiftId } = w.assignmentRow(place);
  w.openShiftRow(place);
  const { findCandidatesForShift } =
    await import("@/lib/coverage/find-candidates");
  return findCandidatesForShift(shiftId, "out");
}

describe("the agency line", () => {
  it.each([
    [{ role: "RN" }, "ms-day", "Ask for an RN trained for Med-Surg"],
    [{ role: "LVN" }, "ms-day", "Ask for an LVN trained for Med-Surg"],
    [{ role: "CNA" }, "ms-day", "Ask for a CNA trained for Med-Surg"],
    [
      { role: "RN", homeUnit: "ICU" },
      "icu-day",
      "Ask for an RN trained for ICU",
    ],
  ] as const)("%o: says whom to ask for, first", async (leaver, def, text) => {
    const { candidates } = await listFor(leaver, { def });
    const agency = candidates.find((c) => c.staffId === "agency")!;
    expect(agency.reasons[0]).toBe(text);
  });

  it("a charge place has no agency line, so its empty list says whom to ask for", async () => {
    const { candidates, nobodyReason, chargePlace } = await listFor(
      { isChargeNurseQualified: true, icuCompetencyLevel: 5 },
      { charge: true },
    );
    expect(candidates).toEqual([]);
    expect(chargePlace).toBe(true);
    expect(nobodyReason).toContain(
      "If you call an agency: ask for an RN trained for Med-Surg who can be charge nurse (charge-qualified, Level 4 or above).",
    );
  });
});
