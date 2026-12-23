import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Table,
  TableActionsCell,
  TableActionsHead,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const SRC = join(process.cwd(), "src");
// The nurse phone pages are cards, and components/ui holds the parts themselves.
const files = ["app", "components"]
  .flatMap((dir) =>
    readdirSync(join(SRC, dir), { recursive: true, encoding: "utf8" }).map(
      (f) => join(dir, f),
    ),
  )
  .filter(
    (f) =>
      f.endsWith(".tsx") &&
      !f.startsWith(join("app", "my")) &&
      !f.startsWith(join("components", "ui")),
  );

describe("table action buttons stay in view", () => {
  it("pins the head and the cell to the right edge, findable by data-slot", () => {
    const html = renderToStaticMarkup(
      createElement(
        Table,
        null,
        createElement(
          TableHeader,
          null,
          createElement(TableRow, null, createElement(TableActionsHead)),
        ),
        createElement(
          TableBody,
          null,
          createElement(
            TableRow,
            null,
            createElement(TableActionsCell, null, "Edit"),
          ),
        ),
      ),
    );
    const pinned = html.match(/<t[hd] data-slot="table-actions"[^>]*>/g) ?? [];
    expect(pinned).toHaveLength(2);
    for (const cell of pinned) expect(cell).toMatch(/\bsticky right-0\b/);
  });

  it("every table row's buttons are in a pinned cell", () => {
    // A full-width row (colSpan) is a form or a heading, not a row's buttons.
    const loose = files.flatMap((f) => {
      const text = readFileSync(join(SRC, f), "utf8");
      const cells =
        text.match(
          /<(TableCell|td)(?=[\s>])[^>]*>[\s\S]*?<\/(TableCell|td)>/g,
        ) ?? [];
      return cells
        .filter(
          (c) =>
            /<(Button|EntityHistoryDialog)\b/.test(c) &&
            !/^<[^>]*colSpan/.test(c),
        )
        .map((c) => `${f}: ${c.slice(0, 80)}`);
    });
    expect(loose).toEqual([]);
  });
});

/** The lists a manager works from, also on a phone. */
const STACKED = ["leave", "callouts", "open-shifts", "swaps"];

describe("a stacked table is cards where it has no room", () => {
  const card = (labelled: boolean) =>
    renderToStaticMarkup(
      createElement(
        Table,
        { stacked: labelled },
        createElement(
          TableBody,
          null,
          createElement(
            TableRow,
            null,
            createElement(TableCell, { label: "Dates" }, "Jan 4"),
            createElement(TableActionsCell, null, "Approve"),
          ),
        ),
      ),
    );

  it("the buttons are pinned only when it is a table, and each value says what it is", () => {
    const html = card(true);
    const actions = html.match(/<td data-slot="table-actions"[^>]*>/)![0];
    // No `sticky` without the width condition: nothing can lie over the row.
    expect(actions).not.toMatch(/["\s]sticky\b/);
    expect(actions).toMatch(/@5xl\/table:sticky/);
    expect(html).toContain('data-label="Dates"');
    expect(html).toContain("@container/table");
  });

  it("a plain table stays as it was", () => {
    const html = card(false);
    expect(html).toMatch(/["\s]sticky right-0\b/);
    expect(html).not.toContain("data-label");
    expect(html).not.toContain("@5xl/table");
  });

  it.each(STACKED)("/%s uses it, with a label on every cell", (page) => {
    const text = readFileSync(join(SRC, "app", page, "page.tsx"), "utf8");
    const tables = text.match(/<Table stacked>[\s\S]*?<\/Table>/g) ?? [];
    expect(tables).toHaveLength(1);
    expect(text).not.toMatch(/<Table>/);
    const cells = tables[0]!.match(/<TableCell(?=[\s>])[^>]*>/g) ?? [];
    expect(cells.length).toBeGreaterThan(4);
    for (const cell of cells) expect(cell).toMatch(/\blabel="/);
  });
});
