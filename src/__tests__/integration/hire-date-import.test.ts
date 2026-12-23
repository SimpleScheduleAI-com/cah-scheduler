/**
 * Imports that say nothing about hire dates (1.36.0). A blank cell stays blank;
 * databases filled before 1.35.1 hold the day of the import instead. Neither
 * may keep the nurses out of a schedule that starts before that day: they are
 * at work. The clock of the harness stands on 2026-11-16.
 */
import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  TODAY,
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "./sample-harness";

useScratchDatabase();
vi.setConfig({ testTimeout: 300_000 });

const PERIOD = { start: "2026-11-02", end: "2026-11-29" };

function withoutHireDates(): Buffer {
  const wb = XLSX.read(buildSampleWorkbook(TODAY), { type: "buffer" });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets["Staff"], {
    header: 1,
    defval: "",
  }) as (string | number)[][];
  const col = rows[0].indexOf("Hire Date");
  for (const r of rows.slice(1)) r[col] = "";
  wb.Sheets["Staff"] = XLSX.utils.aoa_to_sheet(rows);
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

describe("a schedule that starts before the day of the import", () => {
  it.each(["blank", "the import day"])(
    "is fully staffed when every hire date is %s",
    async (stored) => {
      const body = await importWorkbook(withoutHireDates());
      const { db } = await import("@/db");
      const { staff } = await import("@/db/schema");
      if (stored !== "blank")
        db.update(staff).set({ hireDate: "2026-11-16" }).run();
      expect(
        new Set(
          db
            .select()
            .from(staff)
            .all()
            .map((s) => s.hireDate),
        ),
      ).toEqual(new Set([stored === "blank" ? "" : "2026-11-16"]));
      const run = await generateForUnit("Med-Surg", 1, PERIOD, body);
      expect(run.staffingViolations.map((v) => v.description)).toEqual([]);
    },
  );
});
