/** "Needs attention" shows the first lines; the button says how many there are. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AttentionList } from "@/components/queue/attention-list";
import type { QueueLine } from "@/lib/queue/queue-line";

const line = (n: number): QueueLine =>
  ({
    id: `l${n}`,
    kind: "gap",
    unit: "ICU",
    shiftId: `s${n}`,
    when: "Sat, Jan 16",
    what: `Line ${n}`,
    startsIn: { text: "starts in 5 days", urgency: "week" },
    waited: null,
    gaps: [],
    safety: false,
    href: "/schedule/x",
    action: "Open",
  }) as unknown as QueueLine;
const show = (lines: number, total: number) =>
  renderToStaticMarkup(
    createElement(AttentionList, {
      lines: Array.from({ length: lines }, (_, i) => line(i)),
      total,
    }),
  );

describe("Needs attention", () => {
  it('has "Show all (N)" to the To do page when lines are left out', () => {
    const html = show(8, 11);
    expect(html.match(/<li/g)).toHaveLength(8);
    expect(html).toMatch(/href="\/queue"[^>]*>Show all \(11\)</);
  });

  it("has no button when every line is shown", () => {
    expect(show(8, 8)).not.toContain("Show all");
    expect(show(0, 0)).toBe("");
  });
});
