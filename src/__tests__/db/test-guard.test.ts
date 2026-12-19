/**
 * The test-database guard (src/db/test-guard.ts): under Vitest the real
 * database can never be opened. 2026-12-19: a scratch test opened the default
 * path and wrote rows into a working copy's cah-scheduler.db.
 */
import { describe, expect, it, vi } from "vitest";
import path from "path";
import { assertTestDatabasePath, testDatabaseRefusal } from "@/db/test-guard";

const REAL = path.join(process.cwd(), "cah-scheduler.db");

describe("testDatabaseRefusal", () => {
  it("allows anything outside Vitest", () => {
    expect(testDatabaseRefusal({}, REAL)).toBeNull();
  });

  it("refuses when DATABASE_PATH is unset (the default is the real file)", () => {
    expect(testDatabaseRefusal({ VITEST: "true" }, REAL)).toMatch(
      /DATABASE_PATH is not set/,
    );
  });

  it("refuses a file named cah-scheduler.db wherever it is", () => {
    for (const file of [
      REAL,
      "/elsewhere/checkout/cah-scheduler.db",
      "relative/cah-scheduler.db",
    ])
      expect(
        testDatabaseRefusal({ VITEST: "true", DATABASE_PATH: file }, file),
      ).toMatch(/real database file/);
  });

  it("refuses a checking copy under .superpowers/check/", () => {
    const file = path.join(
      process.cwd(),
      ".superpowers/check/founder-check.db",
    );
    expect(
      testDatabaseRefusal({ VITEST: "true", DATABASE_PATH: file }, file),
    ).toMatch(/checking copy/);
  });

  it("allows a scratch file", () => {
    const file = "/tmp/sample-workbook-test-x/scratch-1.db";
    expect(
      testDatabaseRefusal({ VITEST: "true", DATABASE_PATH: file }, file),
    ).toBeNull();
    expect(() =>
      assertTestDatabasePath({ VITEST: "true", DATABASE_PATH: file }, file),
    ).not.toThrow();
  });

  it("assertTestDatabasePath throws a clear error naming the fix", () => {
    expect(() => assertTestDatabasePath({ VITEST: "true" }, REAL)).toThrow(
      /refusing to open the database under Vitest.*useScratchDatabase/,
    );
  });
});

describe("importing @/db under Vitest", () => {
  it("throws when DATABASE_PATH is unset, before any file is touched", async () => {
    const saved = process.env.DATABASE_PATH;
    delete process.env.DATABASE_PATH;
    vi.resetModules();
    try {
      await expect(import("@/db")).rejects.toThrow(
        /refusing to open the database under Vitest/,
      );
    } finally {
      if (saved !== undefined) process.env.DATABASE_PATH = saved;
      vi.resetModules();
    }
  });
});
