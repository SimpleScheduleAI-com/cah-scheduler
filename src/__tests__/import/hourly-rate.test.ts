/**
 * The Staff sheet's optional "Hourly Rate" column (also HourlyRate and
 * hourly_rate): a valid value is kept to the cent; a bad value (text, below 0,
 * above 500) is a warning naming the row and the row still imports with no rate;
 * a workbook with no such column (exported before this change) imports as
 * before with every rate unknown, and one warning says so. The blank template and the full-data export
 * carry the column right after "FTE". Scratch database through DATABASE_PATH
 * for the part that goes through the import route.
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  vi,
} from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import os from "os";
import * as XLSX from "xlsx";
import { generateTemplate, parseExcelFile } from "@/lib/import/parse-excel";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";

const NO_COLUMN_WARNING =
  'The Staff sheet has no "Hourly Rate" column: every hourly rate will be blank after this import.';

vi.setConfig({ testTimeout: 30_000 });

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let openHandles: import("better-sqlite3").Database[] = [];
let testSeq = 0;

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "import-rate-test-"));
  templateDbPath = path.join(baseDir, "template.db");
  const push = spawnSync("npx", ["drizzle-kit", "push", "--force"], {
    cwd: process.cwd(),
    shell: true,
    encoding: "utf8",
    env: { ...process.env, DATABASE_PATH: templateDbPath },
  });
  if (push.status !== 0) {
    throw new Error(
      `drizzle-kit push failed for template DB: ${push.stdout}\n${push.stderr}`,
    );
  }
}, 60_000);

beforeEach(() => {
  const scratch = path.join(baseDir, `scratch-${testSeq++}.db`);
  fs.copyFileSync(templateDbPath, scratch);
  process.env.DATABASE_PATH = scratch;
});

afterEach(() => {
  for (const handle of openHandles) {
    try {
      handle.close();
    } catch {
      // already closed
    }
  }
  openHandles = [];
  process.env = { ...ORIGINAL_ENV };
});

afterAll(() => {
  fs.rmSync(baseDir, { recursive: true, force: true });
});

function workbookBuffer(sheets: Record<string, unknown[][]>): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

const HEAD = ["First Name", "Last Name", "Role", "Employment Type"];
const person = (first: string, rate?: unknown) => [
  first,
  "Reyes",
  "RN",
  "full_time",
  ...(rate === undefined ? [] : [rate]),
];
const rateOf = (r: ReturnType<typeof parseExcelFile>, i: number) =>
  r.staff[i].hourlyRate;
// The tiny workbooks here have no home units, so other warnings appear; only
// the ones about the rate are under test.
const rateWarnings = (warnings: { message: string }[]) =>
  warnings.map((w) => w.message).filter((m) => /hourly rate/i.test(m));

describe("import: the Hourly Rate column", () => {
  it("reads numbers and numeric text to the cent, blank as unknown, under all three header spellings", () => {
    for (const header of ["Hourly Rate", "HourlyRate", "hourly_rate"]) {
      const r = parseExcelFile(
        workbookBuffer({
          Staff: [
            [...HEAD, header],
            person("Ana", 42.5),
            person("Bo", "30.004"),
            person("Cy", ""),
            person("Di", 0),
          ],
        }),
      );
      expect(r.errors).toEqual([]);
      expect(rateWarnings(r.warnings)).toEqual([]);
      expect([0, 1, 2, 3].map((i) => rateOf(r, i))).toEqual([
        42.5,
        30,
        null,
        0,
      ]);
    }
  });

  it("imports a workbook with no rate column as before, every rate unknown, and says so once", () => {
    const r = parseExcelFile(
      workbookBuffer({ Staff: [HEAD, person("Ana"), person("Bo")] }),
    );
    expect(r.errors).toEqual([]);
    // One warning for the sheet, not one per row.
    expect(rateWarnings(r.warnings)).toEqual([NO_COLUMN_WARNING]);
    expect(r.warnings.find((w) => w.message === NO_COLUMN_WARNING)).toEqual({
      sheet: "Staff",
      row: 0,
      message: NO_COLUMN_WARNING,
    });
    expect(r.staff.map((s) => s.hourlyRate)).toEqual([null, null]);
  });

  it("a workbook that has the column (any spelling, blank cells too) gets no such warning", () => {
    for (const header of ["Hourly Rate", "HourlyRate", "hourly_rate"]) {
      const r = parseExcelFile(
        workbookBuffer({
          Staff: [[...HEAD, header], person("Ana", ""), person("Bo", 40)],
        }),
      );
      expect(rateWarnings(r.warnings), header).toEqual([]);
    }
  });

  it("the sample workbook and the blank template have the column, so they give no such warning", () => {
    const sample = buildSampleWorkbook(new Date("2026-11-16T12:00:00Z"));
    const parsedSample = parseExcelFile(
      new Uint8Array(sample).buffer as ArrayBuffer,
    );
    expect(
      parsedSample.warnings.filter((w) => w.message === NO_COLUMN_WARNING),
    ).toEqual([]);
    const parsedTemplate = parseExcelFile(generateTemplate());
    expect(
      parsedTemplate.warnings.filter((w) => w.message === NO_COLUMN_WARNING),
    ).toEqual([]);
  });

  it("warns on text, a negative and a rate above 500, names the row, and still imports the row with no rate", () => {
    const r = parseExcelFile(
      workbookBuffer({
        Staff: [
          [...HEAD, "Hourly Rate"],
          person("Ana", "abc"),
          person("Bo", -5),
          person("Cy", 501),
          person("Di", 40),
        ],
      }),
    );
    expect(r.errors).toEqual([]);
    expect(r.staff.map((s) => s.firstName)).toEqual(["Ana", "Bo", "Cy", "Di"]);
    expect(r.staff.map((s) => s.hourlyRate)).toEqual([null, null, null, 40]);
    expect(rateWarnings(r.warnings)).toEqual([
      'Staff row 2 (Ana Reyes): hourly rate "abc" is not a number between 0 and 500, so it was left blank',
      'Staff row 3 (Bo Reyes): hourly rate "-5" is not a number between 0 and 500, so it was left blank',
      'Staff row 4 (Cy Reyes): hourly rate "501" is not a number between 0 and 500, so it was left blank',
    ]);
  });

  it("the blank template has the column right after FTE, in the header and every example row", () => {
    const wb = XLSX.read(generateTemplate(), { type: "array" });
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets["Staff"], {
      header: 1,
      defval: "",
    });
    const header = rows[0] as string[];
    const fteAt = header.indexOf("FTE");
    expect(header[fteAt + 1]).toBe("Hourly Rate");
    expect(header[fteAt + 2]).toBe("Home Unit");
    const examples = rows
      .slice(1)
      .filter((row) => (row as unknown[]).length > 0);
    expect(examples.length).toBeGreaterThan(5);
    for (const row of examples) {
      const rate = (row as unknown[])[fteAt + 1];
      expect(typeof rate).toBe("number");
      expect(rate as number).toBeGreaterThan(0);
      expect(rate as number).toBeLessThanOrEqual(500);
    }
    // And the template parses clean: the new column lines up with its header.
    const parsed = parseExcelFile(generateTemplate());
    expect(parsed.errors).toEqual([]);
    expect(
      parsed.warnings.filter((w) => /hourly rate/i.test(w.message)),
    ).toEqual([]);
    expect(parsed.staff.every((s) => s.hourlyRate !== null)).toBe(true);
  });
});

describe("import route: stores the rate, and the export carries it", () => {
  async function load() {
    vi.resetModules();
    const dbMod = await import("@/db");
    openHandles.push(dbMod.sqlite);
    const route = await import("@/app/api/import/route");
    return { ...dbMod, route };
  }
  const importFile = async (
    m: Awaited<ReturnType<typeof load>>,
    buf: ArrayBuffer,
  ) => {
    const form = new FormData();
    form.append("file", new File([new Uint8Array(buf)], "x.xlsx"));
    const res = await m.route.POST(
      new Request("http://localhost/api/import", {
        method: "POST",
        body: form,
      }),
    );
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    return body;
  };

  it("stores rates (null when blank or bad) and GET /api/import writes them after FTE", async () => {
    const m = await load();
    const body = await importFile(
      m,
      workbookBuffer({
        Staff: [
          [...HEAD, "Hourly Rate"],
          person("Ana", 42.5),
          person("Bo", "abc"),
          person("Cy", ""),
        ],
      }),
    );
    expect(rateWarnings(body.warnings)).toEqual([
      'Staff row 3 (Bo Reyes): hourly rate "abc" is not a number between 0 and 500, so it was left blank',
    ]);
    const stored = m.db.select().from(m.schema.staff).all();
    expect(
      Object.fromEntries(stored.map((s) => [s.firstName, s.hourlyRate])),
    ).toEqual({ Ana: 42.5, Bo: null, Cy: null });

    const res = await m.route.GET(new Request("http://localhost/api/import"));
    const wb = XLSX.read(Buffer.from(await res.arrayBuffer()), {
      type: "buffer",
    });
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      wb.Sheets["Staff"],
    );
    const header = XLSX.utils.sheet_to_json<string[]>(wb.Sheets["Staff"], {
      header: 1,
    })[0];
    expect(header[header.indexOf("FTE") + 1]).toBe("Hourly Rate");
    expect(
      Object.fromEntries(rows.map((r) => [r["First Name"], r["Hourly Rate"]])),
    ).toEqual({ Ana: 42.5, Bo: "", Cy: "" });
  });

  it("an export from before this change (no rate column) imports with every rate unknown", async () => {
    const m = await load();
    await importFile(
      m,
      workbookBuffer({ Staff: [HEAD, person("Ana"), person("Bo")] }),
    );
    const stored = m.db.select().from(m.schema.staff).all();
    expect(stored).toHaveLength(2);
    expect(stored.every((s) => s.hourlyRate === null)).toBe(true);
  });
});
