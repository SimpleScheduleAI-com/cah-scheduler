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
