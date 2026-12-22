/**
 * The night before leave (1.32.0; founder, 2026-12-22: avoid it, do not forbid
 * it). Leave blocks a shift by the date it starts, so a night that starts the
 * evening before leave is allowed and ends on the first leave day.
 * `endsOnLeave` is the one place that says which shifts those are.
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { endsOnLeave } from "@/lib/engine/scheduler/night-before-leave";
import { passesHardRules } from "@/lib/engine/scheduler/eligibility";
import { buildStateFrom } from "@/lib/engine/scheduler/understaffed";
import type { SchedulerContext } from "@/lib/engine/scheduler/types";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

const leave = (startDate: string, status = "approved", staffId = "ann") => ({
  staffId,
  startDate,
  endDate: "2027-01-20",
  status,
});
const shift = (date: string, startTime: string, durationHours: number) => ({
  date,
  startTime,
  durationHours,
});
const night = shift("2027-01-12", "19:00", 12);

describe("endsOnLeave", () => {
  it("a night that ends on the first day of her approved leave", () => {
    expect(endsOnLeave("ann", night, [leave("2027-01-13")])).toBe(true);
  });

  it("not a day shift on that date, nor a shift that ends exactly at midnight", () => {
    const leaves = [leave("2027-01-13")];
    expect(endsOnLeave("ann", shift("2027-01-12", "07:00", 12), leaves)).toBe(
      false,
    );
    expect(endsOnLeave("ann", shift("2027-01-12", "12:00", 12), leaves)).toBe(
      false,
    );
    expect(endsOnLeave("ann", shift("2027-01-12", "15:00", 9.5), leaves)).toBe(
      true,
    );
  });

  it("not a night two days before, on the first leave day, or before another nurse's leave", () => {
    expect(endsOnLeave("ann", night, [leave("2027-01-14")])).toBe(false);
    expect(endsOnLeave("ann", night, [leave("2027-01-12")])).toBe(false);
    expect(
      endsOnLeave("ann", night, [leave("2027-01-13", "approved", "bob")]),
    ).toBe(false);
  });

  it("not when the leave is only asked for, or refused", () => {
    expect(endsOnLeave("ann", night, [leave("2027-01-13", "pending")])).toBe(
      false,
    );
    expect(endsOnLeave("ann", night, [leave("2027-01-13", "denied")])).toBe(
      false,
    );
  });

  it("across the end of a month", () => {
    expect(
      endsOnLeave("ann", shift("2027-01-31", "19:00", 12), [
        { ...leave("2027-02-01"), endDate: "2027-02-03" },
      ]),
    ).toBe(true);
  });
});

describe("the hard rule is unchanged: leave blocks by the date a shift starts", () => {
  it("the night before leave is allowed, the night of the first leave day is not", () => {
    const nights = ["2027-01-12", "2027-01-13"].map((date) =>
      makeShift({
        id: date,
        date,
        shiftType: "night",
        startTime: "19:00",
        endTime: "07:00",
      }),
    );
    const ann = makeStaff({ id: "ann" });
    const context: SchedulerContext = {
      scheduleId: "s",
      shifts: nights,
      shiftMap: new Map(nights.map((s) => [s.id, s])),
      staffList: [ann],
      staffMap: new Map([["ann", ann]]),
      prnAvailability: [],
      staffLeaves: [leave("2027-01-13")],
      unitConfig: defaultUnitConfig,
      scheduleUnit: "ICU",
      publicHolidays: [],
    };
    const state = buildStateFrom([], []);
    expect(nights.map((n) => passesHardRules(ann, n, state, context))).toEqual([
      true,
      false,
    ]);
  });
});

describe("one definition", () => {
  const root = path.resolve(__dirname, "../..");
  const files = (fs.readdirSync(root, { recursive: true }) as string[])
    .map((f) => f.split(path.sep).join("/"))
    .filter((f) => /\.tsx?$/.test(f) && !f.startsWith("__tests__/"));
  const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");

  it("only night-before-leave.ts defines it", () => {
    expect(
      files.filter((f) => /(function|const)\s+endsOnLeave\b/.test(read(f))),
    ).toEqual(["lib/engine/scheduler/night-before-leave.ts"]);
  });

  it("no other file compares a leave's start with the day a shift ends", () => {
    // Leave is compared with a shift's own date as a range (<=, >=). Equality
    // with a leave's first day, or a range test on the day after a shift, is
    // this question asked a second time.
    const second = files.filter((f) => {
      if (f === "lib/engine/scheduler/night-before-leave.ts") return false;
      const text = read(f);
      if (!/leave/i.test(text)) return false;
      return (
        /\b(l|lv|leave)\.startDate\s*===?(?![=\s]*(l|lv|leave)\.endDate)/.test(
          text,
        ) ||
        /===?\s*(l|lv|leave)\.startDate/.test(text) ||
        /(l|lv|leave)\.startDate\s*<=\s*(addDays\((?!scheduleEndDate)|next|end(s|ed|Date)?\b)/.test(
          text,
        )
      );
    });
    expect(second).toEqual([]);
  });

  it("the closing phase, the final fill's order of choice and the flag all call it", () => {
    for (const f of [
      "lib/engine/scheduler/closing-phase.ts",
      "lib/engine/scheduler/choice.ts",
      "lib/engine/rules/preference-match.ts",
    ])
      expect(read(f), f).toMatch(/\bendsOnLeave\(/);
  });
});
