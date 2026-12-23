/**
 * The leader summary's figures on the page: one table with a column per unit, and
 * under 640 px one block per unit with the hospital last, so nothing is off the
 * side of a phone.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LeaderTable } from "@/components/leader/leader-table";
import type { LeaderFigures, LeaderSummary } from "@/lib/leader/leader-summary";
import type { CountTotals } from "@/lib/staffing/shift-counts";

const NONE: CountTotals = {
  shifts: 0,
  needed: 0,
  filled: 0,
  open: 0,
  short: 0,
  noCharge: 0,
  noSupervisor: 0,
  needAttention: 0,
  extraStaff: 0,
  fillRate: 0,
};
const figures: LeaderFigures = {
  coverage: { period: NONE, split: null },
  callouts: {
    total: 0,
    byStaff: 0,
    byAgency: 0,
    notFilled: 0,
    stillOpen: 0,
    withdrawn: 0,
  },
  agency: { shifts: 1, hours: 12 },
  overtime: { shifts: 0, hours: 0 },
  cost: {
    staffRegular: 0,
    staffOvertime: 0,
    agency: 0,
    total: 0,
    uncosted: { staffCount: 5, hours: 60 },
    noRate: { staffHours: 48, staffOvertimeHours: 0, agencyHours: 12 },
  },
};
const unit = (name: string) => ({
  unit: name,
  status: "Published",
  schedule: { id: name, name: `${name} Jan` },
  otherDates: null,
  figures,
  fairness: null,
});
const data = {
  period: { key: "k", label: "Jan 4 – Jan 31, 2027", holdsToday: false },
  periods: [],
  units: [unit("Med-Surg"), unit("ICU")],
  hospital: figures,
  asOf: "now",
} as unknown as LeaderSummary;

const html = renderToStaticMarkup(createElement(LeaderTable, { data }));
const [table, blocks] = html.split('data-slot="leader-blocks"');

describe("the leader summary's figures", () => {
  it("a phone gets one block per unit, the hospital last", () => {
    const heads = [...blocks.matchAll(/<h2[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(heads).toEqual(["Med-Surg", "ICU", "Hospital"]);
    // No fixed width in a block, and paper prints the table.
    expect(blocks).not.toContain("min-w-");
    expect(html).toMatch(/class="[^"]*@xl:hidden[^"]*print:hidden![^"]*"/);
    expect(table).toMatch(/class="hidden [^"]*@xl:block[^"]*print:block!/);
  });

  it('says "Pay rates not set", with the hours, in both', () => {
    for (const part of [table, blocks]) {
      expect(part).toContain(
        "Pay rates not set (48 staff hours and 12 agency hours)",
      );
      expect(part).toContain("12 h, rate not set");
      expect(part).not.toContain("$0");
    }
  });

  it("on paper no heading is left alone at the foot of a page", () => {
    const css = readFileSync(
      join(process.cwd(), "src/app/globals.css"),
      "utf8",
    );
    const print = css.slice(css.indexOf("@media print"));
    // Each section is one <tbody> that starts with its heading.
    expect(table.match(/<tbody><tr><th[^>]*scope="colgroup"/g)).toHaveLength(
      table.match(/<tbody/g)!.length,
    );
    expect(print).toMatch(
      /\[data-print-page\] tbody,[^{]*\{\s*break-inside: avoid/,
    );
    expect(print).toMatch(
      /tr:has\(> th\[scope="colgroup"\]\) \{\s*break-after: avoid/,
    );
  });
});
