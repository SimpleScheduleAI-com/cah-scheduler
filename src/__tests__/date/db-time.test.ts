/**
 * parseDbTime: SQLite's zone-less UTC text is read as UTC on any host time zone.
 * Run once with TZ=Asia/Kolkata and once with TZ=America/Chicago.
 */

import { describe, it, expect } from "vitest";
import { parseDbTime } from "@/lib/date/db-time";

describe("parseDbTime", () => {
  it("reads a zone-less SQLite timestamp as UTC, whatever the host time zone", () => {
    expect(parseDbTime("2026-11-15 13:23:26")?.toISOString()).toBe(
      "2026-11-15T13:23:26.000Z",
    );
  });

  it("reads fractional seconds in a zone-less timestamp as UTC", () => {
    expect(parseDbTime("2026-11-15 13:23:26.250")?.toISOString()).toBe(
      "2026-11-15T13:23:26.250Z",
    );
  });

  it("leaves an ISO string that carries Z unchanged", () => {
    expect(parseDbTime("2026-11-15T13:23:26.000Z")?.toISOString()).toBe(
      "2026-11-15T13:23:26.000Z",
    );
  });

  it("leaves a string with an explicit offset unchanged", () => {
    expect(parseDbTime("2026-11-15T18:53:26+05:30")?.toISOString()).toBe(
      "2026-11-15T13:23:26.000Z",
    );
  });

  it("passes a date-only string to new Date unchanged", () => {
    const expected = new Date("2026-11-15");
    expect(parseDbTime("2026-11-15")?.getTime()).toBe(expected.getTime());
  });

  it("gives null for null, undefined, empty and garbage", () => {
    expect(parseDbTime(null)).toBeNull();
    expect(parseDbTime(undefined)).toBeNull();
    expect(parseDbTime("")).toBeNull();
    expect(parseDbTime("not a date")).toBeNull();
  });
});
