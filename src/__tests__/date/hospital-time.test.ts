/**
 * "Now at the hospital" and "is this shift over": the hospital's clock, whatever
 * the server's. Texas is UTC-6 in winter and UTC-5 from 8 March to 1 November
 * 2026.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hospitalNow,
  hospitalToday,
  shiftHasEnded,
  shiftHasStarted,
} from "@/lib/date/hospital-time";

const ENV = { ...process.env };
afterEach(() => {
  process.env = { ...ENV };
  vi.restoreAllMocks();
});

const DAY = { startTime: "07:00", durationHours: 12 };
const NIGHT = { startTime: "19:00", durationHours: 12 };
const ended = (
  shift: { startTime: string; durationHours: number },
  date: string,
  utc: string,
) => shiftHasEnded({ ...shift, date }, new Date(utc));

describe("a shift has started", () => {
  const started = (startTime: string, utc: string) =>
    shiftHasStarted({ date: "2026-03-03", startTime }, new Date(utc));

  it("from the minute of its start, and still after midnight and after its end", () => {
    expect(started("07:00", "2026-03-03T12:59:59Z")).toBe(false);
    expect(started("07:00", "2026-03-03T13:00:00Z")).toBe(true);
    expect(started("19:00", "2026-03-04T00:59:59Z")).toBe(false);
    expect(started("19:00", "2026-03-04T01:00:00Z")).toBe(true);
    expect(started("19:00", "2026-03-04T08:00:00Z")).toBe(true);
    expect(started("19:00", "2026-03-05T08:00:00Z")).toBe(true);
  });

  it("asks the hospital's zone, whatever the server's", () => {
    for (const TZ of ["UTC", "Asia/Tokyo", "Pacific/Honolulu"]) {
      process.env.TZ = TZ;
      expect(started("07:00", "2026-03-03T12:59:00Z")).toBe(false);
      expect(started("07:00", "2026-03-03T13:00:00Z")).toBe(true);
    }
    process.env.HOSPITAL_TIME_ZONE = "Pacific/Honolulu";
    expect(started("07:00", "2026-03-03T13:00:00Z")).toBe(false);
    expect(started("07:00", "2026-03-03T17:00:00Z")).toBe(true);
  });
});

describe("now at the hospital", () => {
  it("is US Central by default, on a server in any time zone", () => {
    for (const TZ of ["UTC", "Asia/Tokyo", "Pacific/Honolulu"]) {
      process.env.TZ = TZ;
      const evening = new Date("2026-03-05T01:30:00Z");
      expect(hospitalNow(evening)).toBe("2026-03-04T19:30");
      expect(hospitalToday(evening)).toBe("2026-03-04");
    }
  });

  it("midnight is 00:00 of the new day", () => {
    expect(hospitalNow(new Date("2026-03-05T06:00:00Z"))).toBe(
      "2026-03-05T00:00",
    );
  });

  it("follows HOSPITAL_TIME_ZONE", () => {
    process.env.HOSPITAL_TIME_ZONE = "America/Denver";
    expect(hospitalNow(new Date("2026-03-05T01:30:00Z"))).toBe(
      "2026-03-04T18:30",
    );
  });

  it.each(["", "Texas"])(
    "an unusable setting (%j) falls back to US Central",
    (zone) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      process.env.HOSPITAL_TIME_ZONE = zone;
      expect(hospitalToday(new Date("2026-03-05T01:30:00Z"))).toBe(
        "2026-03-04",
      );
    },
  );
});

describe("a shift is over at its end, not at midnight", () => {
  it("day shift 07:00 to 19:00", () => {
    expect(ended(DAY, "2026-03-04", "2026-03-05T00:59:00Z")).toBe(false);
    expect(ended(DAY, "2026-03-04", "2026-03-05T01:00:00Z")).toBe(true);
  });

  it("a night shift still runs after midnight", () => {
    expect(ended(NIGHT, "2026-03-04", "2026-03-05T06:30:00Z")).toBe(false);
    expect(ended(NIGHT, "2026-03-04", "2026-03-05T12:59:00Z")).toBe(false);
    expect(ended(NIGHT, "2026-03-04", "2026-03-05T13:00:00Z")).toBe(true);
  });

  it("the last night of a month and of a year", () => {
    expect(ended(NIGHT, "2026-02-28", "2026-03-01T12:59:00Z")).toBe(false);
    expect(ended(NIGHT, "2026-12-31", "2027-01-01T12:59:00Z")).toBe(false);
    expect(ended(NIGHT, "2026-12-31", "2027-01-01T13:00:00Z")).toBe(true);
  });

  it("the nights the clocks change still end at 07:00 on the wall clock", () => {
    // Spring: 07:00 on 8 March is 12:00 UTC. Autumn: 07:00 on 1 November is 13:00 UTC.
    expect(ended(NIGHT, "2026-03-07", "2026-03-08T11:59:00Z")).toBe(false);
    expect(ended(NIGHT, "2026-03-07", "2026-03-08T12:00:00Z")).toBe(true);
    expect(ended(NIGHT, "2026-10-31", "2026-11-01T12:59:00Z")).toBe(false);
    expect(ended(NIGHT, "2026-10-31", "2026-11-01T13:00:00Z")).toBe(true);
  });

  it("half hours count", () => {
    const short = { startTime: "07:00", durationHours: 8.5 };
    expect(ended(short, "2026-03-04", "2026-03-04T21:29:00Z")).toBe(false);
    expect(ended(short, "2026-03-04", "2026-03-04T21:30:00Z")).toBe(true);
  });
});
