/**
 * The lists a manager works from (Leave, Callouts, Open Shifts, Swaps, Staff):
 * a table with nothing pinned over anything from a 768 px window, cards below.
 * Widths and heights are measured in a browser; here is what they rest on.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CalloutTable } from "@/components/callouts/callout-table";
import { LeaveTable } from "@/components/leave/leave-table";
import { OpenShiftTable } from "@/components/open-shifts/open-shift-table";
import { StaffTable } from "@/components/staff/staff-table";
import { SwapTable } from "@/components/swaps/swap-table";
import {
  calloutRow,
  leaveRow,
  openShiftRow,
  staffRow,
  swapRow,
} from "../helpers/list-rows";

const no = () => {};
const TABLES: Record<string, ReactElement> = {
  leave: createElement(LeaveTable, {
    rows: [
      leaveRow({ status: "pending" }),
      leaveRow({
        id: "b",
        status: "denied",
        denialReason: "Too many off that week",
      }),
    ],
    saving: false,
    onApprove: no,
    onDeny: no,
    sort: null,
    onSort: no,
    onCancel: no,
    onView: no,
  }),
  callouts: createElement(CalloutTable, {
    rows: [
      calloutRow({ status: "open" }),
      calloutRow({ id: "b", status: "unfilled_approved" }),
    ],
    isPractice: () => false,
    onFind: no,
    onClose: no,
    onView: no,
  }),
  "open-shifts": createElement(OpenShiftTable, {
    rows: [
      openShiftRow({}),
      openShiftRow({ id: "b", status: "filled", filledByName: "Bea Hill" }),
    ],
    isPractice: () => false,
    onReview: no,
    onCancel: no,
  }),
  swaps: createElement(SwapTable, {
    rows: [swapRow({}), swapRow({ id: "b", status: "approved" })],
    saving: false,
    onReview: no,
    onDeny: no,
  }),
  staff: createElement(StaffTable, {
    staff: [staffRow({}), staffRow({ id: "b" })],
    onEdit: no,
    onNameClick: no,
  }),
};

describe.each(Object.entries(TABLES))("the %s list", (page, table) => {
  const html = renderToStaticMarkup(table);
  const row = html.match(/<tr data-slot="list-row"[\s\S]*?<\/tr>/g)!;

  it("has fixed column widths and no pinned column", () => {
    expect(html).toMatch(/<table data-slot="list-table"[^>]*table-fixed/);
    expect(html).not.toMatch(/\bsticky\b/);
    expect(html).not.toContain("overflow-x-auto");
  });

  it("each cell has its place on the card, and no two the same", () => {
    expect(row).toHaveLength(2);
    for (const r of row) {
      const on = [...r.matchAll(/data-on="(\w+)"/g)].map((m) => m[1]);
      expect(on).toEqual(expect.arrayContaining(["who", "status", "actions"]));
      expect(new Set(on).size).toBe(on.length);
    }
  });

  it("one button for the row and the rest in a menu", () => {
    const cell = row[0].match(/data-on="actions"[\s\S]*?<\/td>/)![0];
    expect(cell.match(/<button/g)).toHaveLength(page === "staff" ? 1 : 2);
    if (page !== "staff") expect(cell).toContain('aria-haspopup="menu"');
  });

  it("a badge may wrap and is never cut", () => {
    const badges = html.match(/<span data-slot="badge"[^>]*rounded-xl[^>]*>/g)!;
    expect(badges.length).toBeGreaterThan(1);
    for (const b of badges) {
      expect(b).toContain("whitespace-normal");
      expect(b).not.toContain("whitespace-nowrap");
    }
  });

  it("no text is cut on one line", () => {
    expect(html).not.toMatch(/\btruncate\b/);
  });

  it("the page uses it", () => {
    const file = page === "staff" ? "staff" : page;
    const text = readFileSync(
      join(process.cwd(), "src/app", file, "page.tsx"),
      "utf8",
    );
    expect(text).not.toMatch(/<Table\b/);
  });
});

describe("the dates in them", () => {
  it("have the weekday, and one day is not a range", () => {
    const html = renderToStaticMarkup(TABLES.leave);
    expect(html).toContain("Mon, Jan 4 – Wed, Jan 6");
    expect(html).toContain("Vacation, 3 days");
    expect(renderToStaticMarkup(TABLES.callouts)).toContain("Mon, Dec 28");
    expect(renderToStaticMarkup(TABLES.swaps)).toContain("Wed, Jan 13");
    expect(renderToStaticMarkup(TABLES["open-shifts"])).toContain("Sat, Jan 9");
  });
});

describe("what was cut at laptop width", () => {
  const source = (file: string) =>
    readFileSync(join(process.cwd(), "src/app", file, "page.tsx"), "utf8");

  it("the Audit Trail is one of these tables, so By wraps", () => {
    expect(source("audit")).toContain("<ListTable>");
    expect(source("audit")).not.toMatch(/<Table\b|whitespace-nowrap/);
  });

  it("the tier select has room for its longest words, and covers no shift", () => {
    expect(source("census")).toContain('className="w-52 px-3 max-md:w-full"');
    expect(source("census")).not.toContain("TableActionsCell");
  });
});

describe("the year of a date", () => {
  const at = (now: string, table: (typeof TABLES)[string]) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
    try {
      return renderToStaticMarkup(table).replace(/<[^>]+>/g, "|");
    } finally {
      vi.useRealTimers();
    }
  };

  // At 02:00 UTC on January 1 it is still December 31 at the hospital.
  it.each([
    ["leave", "Mon, Jan 4 – Wed, Jan 6", ", 2027"],
    ["open-shifts", "Sat, Jan 9", ", 2027"],
  ])("%s: said only when it is not this year", (name, days, year) => {
    expect(at("2027-01-01T02:00:00Z", TABLES[name])).toContain(days + year);
    const now = at("2027-01-01T12:00:00Z", TABLES[name]);
    expect(now).toContain(days);
    expect(now).not.toContain(days + year);
  });

  it("callouts: a day of last year has it, one of this year has not", () => {
    expect(at("2027-01-02T12:00:00Z", TABLES.callouts)).toContain(
      "Mon, Dec 28, 2026",
    );
    expect(at("2026-12-27T12:00:00Z", TABLES.callouts)).not.toContain(
      "Mon, Dec 28, 2026",
    );
  });

  it("a leave over New Year has both", () => {
    const table = createElement(LeaveTable, {
      ...(TABLES.leave.props as Parameters<typeof LeaveTable>[0]),
      rows: [leaveRow({ startDate: "2026-12-30", endDate: "2027-01-02" })],
    });
    expect(at("2026-12-27T12:00:00Z", table)).toContain(
      "Wed, Dec 30, 2026 – Sat, Jan 2, 2027",
    );
  });
});

describe("a request whose schedule was archived or replaced", () => {
  const text = (table: ReactElement) =>
    renderToStaticMarkup(table).replace(/<[^>]+>/g, "|");

  it("on Open Shifts: not counted, with the reason, and no Review", () => {
    const list = (counted: boolean) =>
      text(
        createElement(OpenShiftTable, {
          rows: [openShiftRow({ counted })],
          isPractice: () => false,
          onReview: no,
          onCancel: no,
        }),
      );
    expect(list(true)).toContain("Review");
    const gone = list(false);
    expect(gone).toContain("Not counted");
    expect(gone).toContain("Its schedule was archived or replaced");
    expect(gone).not.toContain("Review");
    expect(gone).not.toContain("Amanda Foster");
  });

  it("over, in an archived schedule that was posted: who covered it can be recorded", () => {
    const row = { counted: false, canRecord: true };
    const open = text(
      createElement(OpenShiftTable, {
        rows: [openShiftRow(row)],
        isPractice: () => false,
        onReview: no,
        onCancel: no,
      }),
    );
    expect(open).toContain("Not counted");
    expect(open).toContain(
      "The shift is over and its schedule is archived. You can still record who covered it.",
    );
    expect(open).toContain("Review");
    const calls = text(
      createElement(CalloutTable, {
        rows: [calloutRow({ status: "open", scheduleArchived: true, ...row })],
        isPractice: () => false,
        onFind: no,
        onClose: no,
        onView: no,
      }),
    );
    expect(calls).toContain("Archived schedule, not counted");
    expect(calls).toContain("Find Replacement");
  });

  it("on Callouts: the reason, and nobody can be searched for", () => {
    const list = (counted: boolean) =>
      text(
        createElement(CalloutTable, {
          rows: [calloutRow({ status: "open", counted })],
          isPractice: () => false,
          onFind: no,
          onClose: no,
          onView: no,
        }),
      );
    expect(list(true)).toContain("Find Replacement");
    const gone = list(false);
    expect(gone).toContain("Another schedule replaced this one, not counted");
    expect(gone).not.toContain("Find Replacement");
  });
});
