/**
 * The test-database guard (src/db/test-guard.ts): under Vitest the real
 * database can never be opened. 2026-12-19: a scratch test opened the default
 * path and wrote rows into a working copy's cah-scheduler.db.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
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

  describe("another name for the same file (1.27.0)", () => {
    // A temporary folder holding stand-ins (never the real files): a
    // cah-scheduler.db and a .superpowers/check/ copy, each reached through a
    // symlink with an innocent name.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guard-"));
    const realDb = path.join(dir, "cah-scheduler.db");
    const checkDir = path.join(dir, ".superpowers", "check");
    fs.mkdirSync(checkDir, { recursive: true });
    const checkDb = path.join(checkDir, "founder-check.db");
    fs.writeFileSync(realDb, "");
    fs.writeFileSync(checkDb, "");
    const toReal = path.join(dir, "innocent.db");
    const toCheck = path.join(dir, "innocent2.db");
    const dangling = path.join(dir, "innocent3.db");
    fs.symlinkSync(realDb, toReal);
    fs.symlinkSync(checkDb, toCheck);
    fs.symlinkSync(path.join(dir, "gone", "cah-scheduler.db"), dangling);
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
    const refuse = (file: string) =>
      testDatabaseRefusal({ VITEST: "true", DATABASE_PATH: file }, file);

    it("refuses a symlink to a cah-scheduler.db or to a checking copy", () => {
      expect(refuse(toReal)).toMatch(/real database file/);
      expect(refuse(toCheck)).toMatch(/checking copy/);
      expect(refuse(dangling)).toMatch(/real database file/);
    });

    it("refuses a case variant of the name or the folder (macOS names ignore case)", () => {
      expect(refuse(path.join(dir, "CAH-Scheduler.db"))).toMatch(
        /real database file/,
      );
      expect(
        refuse(path.join(dir, ".Superpowers", "Check", "founder-check.db")),
      ).toMatch(/checking copy/);
    });

    it("still allows a scratch file next to them", () => {
      expect(refuse(path.join(dir, "scratch.db"))).toBeNull();
    });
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
