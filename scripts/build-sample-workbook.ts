/**
 * Regenerates public/sample-hospital-data.xlsx from the code in
 * src/lib/demo/sample-hospital.ts, with leave dates placed relative to today.
 *
 * The committed file is a reviewable snapshot only: GET /api/import builds a
 * fresh workbook on every download. Run after changing the roster:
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

const target = path.join(process.cwd(), "public", "sample-hospital-data.xlsx");
fs.writeFileSync(target, buildSampleWorkbook(new Date()));
console.log(`Wrote ${target}`);
