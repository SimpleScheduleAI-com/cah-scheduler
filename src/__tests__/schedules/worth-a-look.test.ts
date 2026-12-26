/**
 * The notes at the top of the schedule page (1.41.4): there when a per-diem nurse works
 * many weekends, absent when nobody does, and never a flag, a rule broken or something
 * publishing asks about. Real routes on a scratch database; March 2026, four weekends,
 * of which the unit allows a regular nurse 2, and 2 in a row.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { WorthALookNotes } from "@/components/schedule/worth-a-look-notes";
import { publishGate } from "@/lib/schedules/publish-gate";
import { worthALook, type WorthALook } from "@/lib/schedules/worth-a-look";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { request } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

/** The page's notes, and everything that counts as a flag or stops publishing. */
async function page(weekends: string[], employmentType: string) {
  const w = await leaveWorld();
  w.addShift("2026-03-02", "ms-day", "ms");
  w.addShift("2026-03-29", "ms-day", "ms");
  w.person("ann", { employmentType: employmentType as "per_diem" });
  for (const d of weekends) w.work("ann", d);
  const { GET } = await import("@/app/api/schedules/[id]/route");
  const body = await (
    await GET(request("GET", "/api/schedules/ms"), {
      params: Promise.resolve({ id: "ms" }),
    })
  ).json();
  const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
  const { hardViolations, softViolations } = evaluateSchedule("ms");
  const said = JSON.stringify([
    hardViolations,
    softViolations,
    publishGate(hardViolations),
  ]);
  return { notes: body.worthALook as WorthALook[], line: body, said };
}

const THREE = ["2026-03-07", "2026-03-14", "2026-03-21"];
const draw = (notes: WorthALook[], published = false) =>
  renderToStaticMarkup(createElement(WorthALookNotes, { notes, published }));

describe("worth a look before you publish", () => {
  it("names the per-diem nurse, leads to the full sentence, and is counted nowhere", async () => {
    const { notes, line, said } = await page(THREE, "per_diem");
    expect(notes).toEqual([
      {
        id: "per-diem-weekends",
        text: "ann Test (per diem) works 3 weekends in a row.",
      },
    ]);
    expect(line.perDiemWeekendsLine).toContain("ann Test (per diem)");
    expect(said).not.toMatch(/per diem|weekends in a row/i);
    const html = draw(notes);
    expect(html).toContain(
      "Worth a look before you publish: ann Test (per diem) works 3 weekends in a row.",
    );
    expect(html).toContain('href="#per-diem-weekends"');
    expect(html).toContain("print:hidden");
    expect(draw(notes, true)).toContain("Worth a look: ann Test");
  });

  it("says nothing within the unit's numbers", async () => {
    expect((await page(THREE.slice(0, 2), "per_diem")).notes).toEqual([]);
    expect(draw([])).toBe("");
  });

  it("does not name a regular nurse: that is a flag already", async () => {
    expect((await page(THREE, "full_time")).notes).toEqual([]);
  });

  it("in words: weekends in the schedule only, and more than one nurse", () => {
    const period = { worked: 3, of: 4 };
    const text = (names: string[]) =>
      worthALook({
        perDiemWeekends: names.map((name) => ({ name, period })),
      })[0].text;
    expect(text(["Ann Lee"])).toBe(
      "Ann Lee (per diem) works 3 of the 4 weekends in this schedule.",
    );
    expect(text(["Ann Lee", "Bea Fox", "Cy Orr"])).toBe(
      "Ann Lee, Bea Fox and Cy Orr (per diem) work many weekends.",
    );
  });
});
