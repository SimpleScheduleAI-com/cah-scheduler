/**
 * The one rule for a unit's "current schedule": its published schedule
 * covering today, else its most recent published one, else its most recent
 * draft. Archived schedules and the import's PRN template are never current.
 */
import { describe, it, expect } from "vitest";
import { currentScheduleForUnit } from "@/lib/schedules/current";
import { PRN_TEMPLATE_SCHEDULE_ID } from "@/lib/prn-availability";

const TODAY = "2026-03-10";

function sch(
  id: string,
  unit: string,
  status: string,
  startDate: string,
  endDate: string,
) {
  return { id, unit, status, startDate, endDate, createdAt: null };
}

describe("currentScheduleForUnit", () => {
  it("prefers the published schedule covering today over a later draft and an earlier published one", () => {
    const rows = [
      sch("old", "ICU", "published", "2026-01-01", "2026-02-11"),
      sch("now", "ICU", "published", "2026-02-12", "2026-03-25"),
      sch("later", "ICU", "draft", "2026-03-26", "2026-05-06"),
    ];
    expect(currentScheduleForUnit("ICU", rows, TODAY)?.id).toBe("now");
  });

  it("falls back to the most recent published schedule when none covers today", () => {
    const rows = [
      sch("a", "ICU", "published", "2026-01-01", "2026-02-11"),
      sch("b", "ICU", "published", "2026-02-12", "2026-03-05"),
      sch("d", "ICU", "draft", "2026-03-06", "2026-04-16"),
    ];
    expect(currentScheduleForUnit("ICU", rows, TODAY)?.id).toBe("b");
  });

  it("falls back to the most recent draft when nothing is published", () => {
    const rows = [
      sch("d1", "ICU", "draft", "2026-03-01", "2026-04-11"),
      sch("d2", "ICU", "draft", "2026-04-12", "2026-05-23"),
    ];
    expect(currentScheduleForUnit("ICU", rows, TODAY)?.id).toBe("d2");
    expect(currentScheduleForUnit("ICU", [], TODAY)).toBeNull();
  });

  it("looks only at the unit's own schedules; null means every unit", () => {
    const rows = [
      sch("icu", "ICU", "published", "2026-03-01", "2026-04-11"),
      sch("ms", "Med-Surg", "published", "2026-03-02", "2026-04-12"),
    ];
    expect(currentScheduleForUnit("Med-Surg", rows, TODAY)?.id).toBe("ms");
    expect(currentScheduleForUnit("ER", rows, TODAY)).toBeNull();
    expect(currentScheduleForUnit(null, rows, TODAY)?.id).toBe("ms");
  });

  it("never picks an archived schedule or the PRN import template", () => {
    const rows = [
      sch("arch", "ICU", "archived", "2026-03-01", "2026-04-11"),
      // the template, even with a status that would qualify and dates covering today
      sch(
        PRN_TEMPLATE_SCHEDULE_ID,
        "ICU",
        "published",
        "2026-01-01",
        "2027-12-31",
      ),
      sch("draft", "ICU", "draft", "2026-03-01", "2026-04-11"),
    ];
    expect(currentScheduleForUnit("ICU", rows, TODAY)?.id).toBe("draft");
    expect(
      currentScheduleForUnit(
        "ICU",
        rows.filter((r) => r.id !== "draft"),
        TODAY,
      ),
    ).toBeNull();
  });
});
