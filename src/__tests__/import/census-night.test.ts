/**
 * Night numbers on the Census Bands sheet: three optional columns (Night RNs,
 * Night LVNs or Night LPNs, Night CNAs). Blank or missing = same as day,
 * stored as null. A number must be whole and zero or more.
 */

import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { parseExcelFile, generateTemplate } from "@/lib/import/parse-excel";

const BASE_HEADERS = [
  "Name",
  "Unit",
  "Color",
  "Min Patients",
  "Max Patients",
  "Required RNs",
  "Required LVNs",
  "Required CNAs",
];

function bandsBuffer(headers: string[], row: unknown[]): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([headers, row]),
    "Census Bands",
  );
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

const DAY_ROW = ["Normal", "ICU", "green", 5, 8, 2, 1, 2];

describe("import: Census Bands night columns", () => {
  it("Night CNAs = 1 parses to requiredCnasNight 1; the other nights stay null", () => {
    const result = parseExcelFile(
      bandsBuffer([...BASE_HEADERS, "Night CNAs"], [...DAY_ROW, 1]),
    );
    expect(result.errors).toEqual([]);
    expect(result.censusBands).toHaveLength(1);
    expect(result.censusBands[0].requiredCNAsNight).toBe(1);
    expect(result.censusBands[0].requiredRNsNight).toBeNull();
    expect(result.censusBands[0].requiredLPNsNight).toBeNull();
  });

  it("a sheet with no night columns parses with the three night fields null", () => {
    const result = parseExcelFile(bandsBuffer(BASE_HEADERS, DAY_ROW));
    expect(result.errors).toEqual([]);
    const band = result.censusBands[0];
    expect(band.requiredRNsNight).toBeNull();
    expect(band.requiredLPNsNight).toBeNull();
    expect(band.requiredCNAsNight).toBeNull();
    expect(band.requiredRNs).toBe(2);
    expect(band.requiredLPNs).toBe(1);
    expect(band.requiredCNAs).toBe(2);
  });

  it("blank night cells are null, and 0 is kept as 0 (zero CNAs at night)", () => {
    const result = parseExcelFile(
      bandsBuffer(
        [...BASE_HEADERS, "Night RNs", "Night LVNs", "Night CNAs"],
        [...DAY_ROW, "", 1, 0],
      ),
    );
    expect(result.errors).toEqual([]);
    const band = result.censusBands[0];
    expect(band.requiredRNsNight).toBeNull();
    expect(band.requiredLPNsNight).toBe(1);
    expect(band.requiredCNAsNight).toBe(0);
  });

  it("accepts Night LPNs as well as Night LVNs", () => {
    const result = parseExcelFile(
      bandsBuffer([...BASE_HEADERS, "Night LPNs"], [...DAY_ROW, 2]),
    );
    expect(result.errors).toEqual([]);
    expect(result.censusBands[0].requiredLPNsNight).toBe(2);
  });

  it("a blank Night LVNs cell does not shadow a filled Night LPNs column", () => {
    const result = parseExcelFile(
      bandsBuffer(
        [...BASE_HEADERS, "Night LVNs", "Night LPNs"],
        [...DAY_ROW, "", 2],
      ),
    );
    expect(result.errors).toEqual([]);
    expect(result.censusBands[0].requiredLPNsNight).toBe(2);
  });

  it("a real 0 in Night LVNs is kept and not replaced by the Night LPNs column", () => {
    const result = parseExcelFile(
      bandsBuffer(
        [...BASE_HEADERS, "Night LVNs", "Night LPNs"],
        [...DAY_ROW, 0, 2],
      ),
    );
    expect(result.errors).toEqual([]);
    expect(result.censusBands[0].requiredLPNsNight).toBe(0);
  });

  it("a filled Night LVNs cell still wins over Night LPNs", () => {
    const result = parseExcelFile(
      bandsBuffer(
        [...BASE_HEADERS, "Night LVNs", "Night LPNs"],
        [...DAY_ROW, 1, 2],
      ),
    );
    expect(result.censusBands[0].requiredLPNsNight).toBe(1);
  });

  it("a blank Required LPNs cell does not shadow a filled Required LVNs column", () => {
    const headers = BASE_HEADERS.filter((h) => h !== "Required LVNs");
    const result = parseExcelFile(
      bandsBuffer(
        [...headers, "Required LPNs", "Required LVNs"],
        ["Normal", "ICU", "green", 5, 8, 2, 2, "", 3],
      ),
    );
    expect(result.errors).toEqual([]);
    expect(result.censusBands[0].requiredLPNs).toBe(3);
  });

  it("a negative night number is an error on that row", () => {
    const result = parseExcelFile(
      bandsBuffer([...BASE_HEADERS, "Night RNs"], [...DAY_ROW, -1]),
    );
    expect(result.censusBands).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ sheet: "Census Bands", row: 2 });
    expect(result.errors[0].message).toContain("Night RNs");
  });

  it("a fractional or non-numeric night number is an error", () => {
    const fraction = parseExcelFile(
      bandsBuffer([...BASE_HEADERS, "Night CNAs"], [...DAY_ROW, 1.5]),
    );
    expect(fraction.censusBands).toHaveLength(0);
    expect(fraction.errors[0].message).toContain("Night CNAs");

    const text = parseExcelFile(
      bandsBuffer([...BASE_HEADERS, "Night LVNs"], [...DAY_ROW, "two"]),
    );
    expect(text.censusBands).toHaveLength(0);
    expect(text.errors[0].message).toContain("Night LVNs");
  });

  it("the template's Census Bands sheet carries the three night columns and parses clean", () => {
    const template = generateTemplate();
    const wb = XLSX.read(template, { type: "array" });
    const header = (
      XLSX.utils.sheet_to_json(wb.Sheets["Census Bands"], {
        header: 1,
      }) as unknown[][]
    )[0];
    expect(header).toEqual(
      expect.arrayContaining(["Night RNs", "Night LVNs", "Night CNAs"]),
    );
    const parsed = parseExcelFile(template);
    expect(parsed.errors).toEqual([]);
    expect(parsed.censusBands.length).toBeGreaterThan(0);
    expect(parsed.censusBands.every((b) => b.requiredRNsNight === null)).toBe(
      true,
    );
  });
});
