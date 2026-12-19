/**
 * For test files that never query the database but import modules that open
 * it (`@/db` through the rule registry or the scheduler): points
 * DATABASE_PATH at a new, empty scratch file in the OS temp folder before any
 * of them loads, so the guard in src/db/test-guard.ts is satisfied without
 * the real cah-scheduler.db ever being opened. Import it FIRST in the file.
 * A test that needs tables uses useScratchDatabase()
 * (src/__tests__/integration/sample-harness.ts) instead.
 */
import fs from "fs";
import os from "os";
import path from "path";

if (!process.env.DATABASE_PATH) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "empty-scratch-db-"));
  process.env.DATABASE_PATH = path.join(dir, "scratch.db");
}
