/**
 * The one rule for which schedule a unit shows: the published one covering
 * today, else the draft covering today, else the next to start, else the last
 * one that ended. Each comes with what it is, so a schedule of the future or
 * the past is never shown as if it were now. Archived schedules and the
 * import's PRN template are never shown.
 */
import { describe, it, expect } from "vitest";
import { shownSchedule, shownScheduleNote } from "@/lib/schedules/current";
import type { HistoryStatus } from "@/lib/history/record-schedules";
import { PRN_TEMPLATE_SCHEDULE_ID } from "@/lib/prn-availability";

const TODAY = "2026-03-10";

function sch(
  id: string,
  unit: string,
  status: string,
  startDate: string,
  endDate: string,
) {
  return {
    id,
    name: id,
    unit,
    status: status as HistoryStatus,
    startDate,
    endDate,
    createdAt: "",
    publishedAt: null,
    hasWork: true,
  };
}
const shown = (unit: string | null, rows: ReturnType<typeof sch>[]) => {
  const s = shownSchedule(unit, rows, TODAY);
  return s && [s.schedule.id, s.state];
};

describe("shownSchedule", () => {
  it("prefers the published schedule covering today over a draft covering today and a later one", () => {
    expect(
      shown("ICU", [
        sch("old", "ICU", "published", "2026-01-01", "2026-02-11"),
        sch("now", "ICU", "published", "2026-02-12", "2026-03-25"),
        sch("draft", "ICU", "draft", "2026-03-01", "2026-04-11"),
        sch("later", "ICU", "published", "2026-03-26", "2026-05-06"),
      ]),
    ).toEqual(["now", "current"]);
  });

  it("shows the draft covering today when none is published for today", () => {
    expect(
      shown("ICU", [
        sch("b", "ICU", "published", "2026-02-12", "2026-03-05"),
        sch("d", "ICU", "draft", "2026-03-06", "2026-04-16"),
        sch("later", "ICU", "published", "2026-04-17", "2026-05-28"),
      ]),
    ).toEqual(["d", "draft"]);
  });

  it("shows the next to start when none covers today, the published one first on a tie", () => {
    const rows = [
      sch("b", "ICU", "published", "2026-02-12", "2026-03-05"),
      sch("far", "ICU", "published", "2026-05-01", "2026-06-11"),
      sch("draft", "ICU", "draft", "2026-03-20", "2026-04-30"),
    ];
    expect(shown("ICU", rows)).toEqual(["draft", "next"]);
    expect(
      shown("ICU", [
        ...rows,
        sch("pub", "ICU", "published", "2026-03-20", "2026-04-30"),
      ]),
    ).toEqual(["pub", "next"]);
  });

  it("shows the last one that ended, as ended, when nothing follows", () => {
    expect(
      shown("ICU", [
        sch("a", "ICU", "published", "2026-01-01", "2026-02-11"),
        sch("b", "ICU", "published", "2026-02-12", "2026-03-09"),
      ]),
    ).toEqual(["b", "ended"]);
    expect(shown("ICU", [])).toBeNull();
  });

  it("covers its first and its last day", () => {
    for (const [from, to] of [
      [TODAY, "2026-04-01"],
      ["2026-02-01", TODAY],
    ])
      expect(shown("ICU", [sch("s", "ICU", "published", from, to)])).toEqual([
        "s",
        "current",
      ]);
  });

  it("looks only at the unit's own schedules; null means every unit", () => {
    const rows = [
      sch("icu", "ICU", "published", "2026-03-01", "2026-04-11"),
      sch("ms", "Med-Surg", "published", "2026-03-02", "2026-04-12"),
    ];
    expect(shown("Med-Surg", rows)).toEqual(["ms", "current"]);
    expect(shown("ER", rows)).toBeNull();
    expect(shown(null, rows)).toEqual(["ms", "current"]);
  });

  it("never picks an archived schedule or the PRN import template", () => {
    expect(
      shown("ICU", [
        sch("arch", "ICU", "archived", "2026-03-01", "2026-04-11"),
        sch(
          PRN_TEMPLATE_SCHEDULE_ID,
          "ICU",
          "published",
          "2026-01-01",
          "2027-12-31",
        ),
      ]),
    ).toBeNull();
  });
});

describe("shownScheduleNote", () => {
  const note = (...rows: ReturnType<typeof sch>[]) =>
    shownScheduleNote("ICU", shownSchedule("ICU", rows, TODAY));
  it("says what is shown in plain words", () => {
    expect(
      note(sch("Mar", "ICU", "published", "2026-03-01", "2026-04-11")),
    ).toBeNull();
    expect(note(sch("Mar", "ICU", "draft", "2026-03-01", "2026-04-11"))).toBe(
      "Draft, not published",
    );
    expect(
      note(sch("ICU Apr–May", "ICU", "draft", "2026-04-06", "2026-05-17")),
    ).toBe(
      'No schedule covers today for ICU. Next: "ICU Apr–May" starts Mon, Apr 6. It is a draft, not published.',
    );
    expect(
      note(sch("ICU Jan", "ICU", "published", "2026-01-01", "2026-02-11")),
    ).toBe(
      'No schedule covers today for ICU. The last one, "ICU Jan", ended Wed, Feb 11.',
    );
    expect(note()).toBe("No schedule yet for ICU.");
  });
});
