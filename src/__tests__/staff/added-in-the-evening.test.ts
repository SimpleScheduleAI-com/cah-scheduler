/**
 * A nurse added in the evening can take tonight's callout (1.37.0). At 7 PM in
 * Texas it is already tomorrow in UTC: the Add Staff form starts the hire date
 * at the hospital's day, also when the page was opened the day before.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { newStaffForm } from "@/components/staff/staff-form";
import { fillWorld } from "../helpers/fill-world";
import { request, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
afterEach(() => {
  vi.useRealTimers();
});

describe("Add Staff in the evening, US Central", () => {
  it("fills in today, and she is offered and saved for tonight", async () => {
    // Mon, Mar 2, 6 PM in Texas; Mar 3 in UTC. The night shift starts at 7 PM.
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-03-03T00:00:00Z"),
    });
    const w = await fillWorld();
    w.person("out");
    const place = w.put("out", "2026-03-02", "ms-night");
    const { shiftId } = w.assignmentRow(place);
    const calloutId = w.calloutRow(place);

    const form = newStaffForm(["Med-Surg", "ICU"]);
    expect(form.hireDate).toBe("2026-03-02");
    expect(form.icuCompetencyLevel).toBeNull();
    const route = await import("@/app/api/staff/route");
    const res = await route.POST(
      request("POST", "/api/staff", {
        ...form,
        firstName: "Nia",
        lastName: "Cole",
        homeUnit: "Med-Surg",
        icuCompetencyLevel: 3,
      }),
    );
    expect(res.status).toBe(201);
    const { id } = await res.json();

    const listed = (await w.calloutList(shiftId, "out")).find(
      (c) => c.staffId === id,
    );
    expect(listed).toMatchObject({ isEligible: true, isAvailable: true });
    expect((await w.fillBy("callout", calloutId, id)).status).toBe(200);
    expect(w.onShift(shiftId)).toEqual([id]);
  });
});
