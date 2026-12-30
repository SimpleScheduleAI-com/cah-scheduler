/**
 * Regenerates public/sample-hospital-data.xlsx (the full roster minus
 * DEMO_LEFT_OUT, as the app serves it) and
 * public/sample-hospital-short-staffed.xlsx (the full roster minus
 * SHORT_STAFFED_VACANCIES) from the code in src/lib/demo/sample-hospital.ts,
 * with leave dates placed relative to today.
 *
 * The committed files are reviewable snapshots only: GET /api/import (and
 * GET /api/import?sample=short-staffed) builds a fresh workbook on every
 * download. Run after changing the roster:
 *
 *   npx tsx scripts/build-sample-workbook.ts
 *
 * The sample hourly rates depend on the build date: years of service count to
 * 1 January of the build year (`sampleHourlyRate`). Rebuilding the snapshot in
 * a later calendar year therefore changes the rates, and `TODAY` (defined in
 * src/__tests__/integration/sample-harness.ts, used by
 * src/__tests__/integration/sample-workbook.test.ts) must move to the same
 * year, or the test that compares the snapshot with the code fails.
 */
import fs from "node:fs";
import path from "node:path";
import { buildSampleWorkbook } from "../src/lib/demo/sample-hospital";

const today = new Date();
for (const [file, shortStaffed] of [
  ["sample-hospital-data.xlsx", false],
  ["sample-hospital-short-staffed.xlsx", true],
] as const) {
  const target = path.join(process.cwd(), "public", file);
  fs.writeFileSync(
    target,
    buildSampleWorkbook(today, { shortStaffed, trimmed: !shortStaffed }),
  );
  console.log(`Wrote ${target}`);
}
