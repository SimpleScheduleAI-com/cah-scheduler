/**
 * The Role column of the Staff sheet accepts LVN (Texas) as well as LPN.
 * LVN is stored as "LPN"; the stored value never changes.
 */

import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { parseExcelFile } from "@/lib/import/parse-excel";

function workbookBuffer(sheets: Record<string, unknown[][]>): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

function staffBuffer(role: string): ArrayBuffer {
  return workbookBuffer({
    Staff: [
      [
        "First Name",
        "Last Name",
        "Role",
        "Employment Type",
        "FTE",
        "Home Unit",
      ],
      ["Ana", "Reyes", role, "full_time", 1, "ICU"],
    ],
  });
}

describe("import: Role column", () => {
  it("accepts LVN and stores it as LPN", () => {
    const result = parseExcelFile(staffBuffer("LVN"));
    expect(result.errors).toEqual([]);
    expect(result.staff).toHaveLength(1);
    expect(result.staff[0].role).toBe("LPN");
  });

  it("trims and ignores case: 'lvn ' stores as LPN", () => {
    const result = parseExcelFile(staffBuffer("lvn "));
    expect(result.errors).toEqual([]);
    expect(result.staff[0].role).toBe("LPN");
  });

  it("still accepts LPN and stores LPN", () => {
    const result = parseExcelFile(staffBuffer("LPN"));
    expect(result.errors).toEqual([]);
    expect(result.staff[0].role).toBe("LPN");
  });

  it("rejects an unknown role with the LVN wording and the original text", () => {
    const result = parseExcelFile(staffBuffer("Tech"));
    expect(result.staff).toHaveLength(0);
    expect(result.errors.map((e) => e.message)).toContain(
      'Invalid Role "Tech". Must be RN, LVN, or CNA',
    );
  });

  it("a Census Bands sheet headed Required LVNs is read", () => {
    const result = parseExcelFile(
      workbookBuffer({
        "Census Bands": [
          [
            "Name",
            "Unit",
            "Color",
            "Min Patients",
            "Max Patients",
            "Required RNs",
            "Required LVNs",
            "Required CNAs",
          ],
          ["Normal", "ICU", "green", 5, 8, 4, 2, 0],
        ],
      }),
    );
    expect(result.errors).toEqual([]);
    expect(result.censusBands).toHaveLength(1);
    expect(result.censusBands[0].requiredLPNs).toBe(2);
  });
});
