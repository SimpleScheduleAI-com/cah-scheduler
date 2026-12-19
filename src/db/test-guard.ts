import fs from "fs";
import path from "path";

/**
 * Under Vitest the database may only be a scratch file (2026-12-19). A test
 * that opened the default path wrote rows into the real `cah-scheduler.db` of
 * a working copy, the file the founder's checking copy is made from. So when
 * `process.env.VITEST` is set, `src/db/index.ts` refuses to open:
 *
 *  - any path when `DATABASE_PATH` is unset (the default is the project's own
 *    `cah-scheduler.db`);
 *  - any file named `cah-scheduler.db`, wherever it is (the real database of
 *    this or any other checkout);
 *  - any file under a `.superpowers/check/` folder (the founder's checking
 *    copies).
 *
 * The path is compared after symlinks are followed (`fs.realpathSync` when
 * it exists; a dangling link by its target) and lower-cased, because a
 * symlink with another name, or a case variant of the name on macOS, opens
 * the same file (1.27.0, the independent check of 2026-12-19).
 *
 * A test gets a scratch database with `useScratchDatabase()`
 * (src/__tests__/integration/sample-harness.ts) or by pointing
 * `DATABASE_PATH` at a file of its own before it imports `@/db`. Outside
 * Vitest nothing changes. Returns the reason, or null when the path is
 * allowed; `assertTestDatabasePath` throws on a reason.
 */
export function testDatabaseRefusal(
  env: Record<string, string | undefined>,
  file: string,
): string | null {
  if (!env.VITEST) return null;
  if (!env.DATABASE_PATH)
    return "DATABASE_PATH is not set, so the real cah-scheduler.db would be opened";
  const resolved = followLinks(path.resolve(file));
  const lower = resolved.split(path.sep).join("/").toLowerCase();
  if (path.posix.basename(lower) === "cah-scheduler.db")
    return `${resolved} is a real database file (cah-scheduler.db)`;
  if (lower.includes("/.superpowers/check/"))
    return `${resolved} is a checking copy under .superpowers/check/`;
  return null;
}

/**
 * The file `file` names: `fs.realpathSync` when it exists; a symlink whose
 * target does not exist by that target (opening would create it); otherwise
 * the real path of the nearest folder that exists, with the rest appended.
 */
function followLinks(file: string, depth = 0): string {
  try {
    return fs.realpathSync(file);
  } catch {
    // Not there (or a dangling link): follow below.
  }
  if (depth < 16) {
    try {
      if (fs.lstatSync(file).isSymbolicLink())
        return followLinks(
          path.resolve(path.dirname(file), fs.readlinkSync(file)),
          depth + 1,
        );
    } catch {
      // No such entry.
    }
  }
  const parent = path.dirname(file);
  if (parent === file) return file;
  return path.join(followLinks(parent, depth + 1), path.basename(file));
}

export function assertTestDatabasePath(
  env: Record<string, string | undefined>,
  file: string,
): void {
  const reason = testDatabaseRefusal(env, file);
  if (reason)
    throw new Error(
      `[db] refusing to open the database under Vitest: ${reason}. ` +
        "Use useScratchDatabase() (src/__tests__/integration/sample-harness.ts) " +
        "or set DATABASE_PATH to a scratch file before importing @/db.",
    );
}
