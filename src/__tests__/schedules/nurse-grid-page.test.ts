/**
 * The "By nurse" view from the schedule route to the page: who has a row, whose
 * leave shows, and that its hours are those of "Hours against contract". Real
 * route handler on a scratch database.
 */
import fs from "fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";
import { NurseGrid } from "@/components/schedule/nurse-grid";
import { request, useSwapDatabase } from "../helpers/swap-world";
import { day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

async function world() {
  const w = await fillWorld();
  w.person("ann", { isChargeNurseQualified: true, icuCompetencyLevel: 5 });
  w.person("off");
  w.person("gone", { isActive: false });
  w.person("pat", { employmentType: "per_diem" });
  w.person("agnes", { employmentType: "agency", homeUnit: null });
  w.person("idle", { employmentType: "agency", homeUnit: null });
  w.person("icu", { homeUnit: "ICU" });
  w.put("ann", day(3), "ms-day", { isChargeNurse: true });
  w.put("ann", day(4), "ms-night");
  w.put("pat", day(3), "ms-night");
  w.put("agnes", day(5));
  w.put("off", day(6), "ms-day", { status: "cancelled" });
  const leave = (startDate: string, status: "approved" | "pending") =>
    w.db
      .insert(w.schema.staffLeave)
      .values({
        staffId: "off",
        leaveType: "medical",
        startDate,
        endDate: startDate,
        status,
      })
      .run();
  leave(day(6), "approved");
  leave(day(9), "pending");
  w.db
    .insert(w.schema.publicHoliday)
    .values({ date: day(10), name: "Founders Day", year: 2026 })
    .run();
  const { GET } = await import("@/app/api/schedules/[id]/route");
  const res = await GET(request("GET", "/api/schedules/ms"), {
    params: Promise.resolve({ id: "ms" }),
  });
  return res.json();
}

describe("the By nurse view", () => {
  it("lists the unit's staff, and others only when they work here", async () => {
    const { nurseGrid, hoursAgainstContract } = await world();
    expect(nurseGrid.people.map((p: { id: string }) => p.id).sort()).toEqual([
      "agnes",
      "ann",
      "off",
      "pat",
    ]);
    // Dates only: why somebody is away is not on a page that is hung up.
    expect(nurseGrid.leave).toEqual([
      { staffId: "off", startDate: day(6), endDate: day(6) },
    ]);
    const hours = Object.fromEntries(
      nurseGrid.people.map((p: { id: string; scheduledHours: number }) => [
        p.id,
        p.scheduledHours,
      ]),
    );
    expect(hours).toEqual({ ann: 24, off: 0, pat: 12, agnes: 12 });
    for (const row of hoursAgainstContract)
      expect(hours[row.staffId]).toBe(row.scheduledHours);
  });

  it("is drawn as tables with headers, one per group, and the cover under them", async () => {
    const s = await world();
    const html = renderToStaticMarkup(
      createElement(NurseGrid, {
        source: s.nurseGrid,
        startDate: s.startDate,
        endDate: s.endDate,
        shifts: s.shifts,
        contract: s.hoursAgainstContract,
        ruleBroken: [],
        fairnessFlags: [
          {
            shiftId: `ms|ms-night|${day(4)}`,
            staffId: "ann",
            description: "ann Test (0.9 FTE, 36h/week) reaches 48h",
          },
        ],
        oneShift: 12,
        onShiftClick: () => {},
      }),
    );
    expect(
      [...html.matchAll(/<caption[^>]*>([^<]*)/g)].map((m) => m[1]),
    ).toEqual([
      "RN: shifts of each person by day",
      "Agency: shifts of each person by day",
      "Cover: places filled of places needed, by day",
    ]);
    expect(html.match(/<th scope="row"/g)).toHaveLength(4 + 2);
    // The hours column stays in view, over the days, and not on paper (1.41.10):
    // a heading and rows for each of the three tables.
    const last = [
      ...html.matchAll(
        /<t[hd][^>]*class="([^"]*)"[^>]*>(?:(?!<t[hd]).)*?<\/t[hd]><\/tr>/g,
      ),
    ];
    expect(last).toHaveLength(3 + 4 + 2);
    for (const [, classes] of last)
      expect(classes).toMatch(
        /^(?=.*\bsticky right-0 z-10\b)(?=.*\bprint:static\b)(?=.*\bbg-(card|muted)(\s|$))/,
      );
    expect(html).toContain(
      'aria-label="ann Test, Tue, Mar 3: day shift, charge nurse"',
    );
    expect(html).toContain('data-tip="off Test, Fri, Mar 6: approved leave"');
    expect(html).toContain("holiday: Founders Day");
    expect(html).not.toMatch(/medical/i);
    // Every box with a shift can be pressed; blank and leave boxes cannot.
    expect(html.match(/<button[^>]*Test, /g)).toHaveLength(4);
    // The reason is in the box's name, and Tab stops in the grid once.
    expect(html).toContain(
      'aria-label="ann Test, Wed, Mar 4: night shift, fairness flag. ann Test (36h/week) reaches 48h"',
    );
    expect(
      html.match(
        /<button[^>]*tabindex="0"[^>]*data-|data-box[^>]*tabindex="0"/gi,
      ),
    ).toHaveLength(1);
    // Somebody without contract hours is said to be, beside the name.
    expect(html).toContain(">Per Diem<");
    // Paper has the hours alone.
    expect(html).toMatch(/hidden print:inline">24 h</);
  });
});

it("the page has the counts, then the grid, then every other box (1.39.1)", () => {
  const page = fs.readFileSync("src/app/schedule/[id]/page.tsx", "utf8");
  const at = [
    "{/* Summary cards */}",
    "<ScheduleViews",
    "<MustFixList",
    "{RULES_AND_GAPS} —",
    "Fairness Flags —",
    "<WeekendShareNote",
    "<LaborCostCard",
    "Hours against contract\n",
  ].map((text) => page.indexOf(text));
  expect(at).not.toContain(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
});
