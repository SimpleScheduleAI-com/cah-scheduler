/**
 * "Log a Callout" starts empty each time (1.37.0): it kept the last nurse, so a
 * second callout could be logged for the wrong one. The page cannot be rendered
 * here, so its source is read: the form is cleared when it opens and after a
 * save, and clearing covers every field of it.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const page = fs.readFileSync(
  path.join(process.cwd(), "src/app/callouts/page.tsx"),
  "utf8",
);

it("is cleared on opening and after saving", () => {
  expect(page).toMatch(/clearLogForm\(\);\s+setLogDialogOpen\(true\)/);
  expect(page).toMatch(/setLogDialogOpen\(false\);\s+clearLogForm\(\)/);
  const clear = /function clearLogForm\(\) \{([\s\S]*?)\n  \}/.exec(page)![1];
  for (const field of [
    'setSelectedScheduleId("")',
    'setStaffFilter("")',
    "setSelectedAssignment(null)",
    'setCalloutReason("sick")',
    'setCalloutDetail("")',
  ])
    expect(clear).toContain(field);
});
