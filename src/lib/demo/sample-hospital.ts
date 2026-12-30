/**
 * The demo hospital: a Texas-style critical access hospital with two units, a
 * 21-bed Medical-Surgical and Swing Bed unit and a 4-bed ICU, each with its own
 * staff, written as an .xlsx workbook in the import template's layout.
 *
 * Pure: no database access and no clock reads. Everything that depends on the
 * current date (leave and holidays) is computed from the `today` argument, so
 * the same `today` always gives the same workbook. Names are fictional, except
 * the two demo logins (James Wilson, Olivia Bennett) that
 * src/lib/auth/provision-users.ts binds to staff rows by name.
 *
 * The rosters are sized so the schedule generator can staff every shift of a
 * 6-week schedule of either unit at the Normal Census band (Med-Surg: by day 2
 * RN, 1 LVN, 2 CNA, by night 2 RN, 1 LVN, 1 CNA; ICU: 2 RN, day and night) with
 * no agency staff, each unit with its own people. A test
 * (src/__tests__/integration/sample-workbook.test.ts) holds it to that.
 *
 * Three nurses are cross-trained for the other unit (Tiffany Ross and Kevin
 * Turner of Med-Surg for the ICU, Naomi Whitaker of the ICU for Med-Surg), so
 * the rule that a nurse works only in a unit she is trained for, and the
 * counting of her shifts in the other unit, show on the demo. Everyone else
 * works in her home unit only. A test (src/__tests__/integration/two-units.test.ts)
 * checks both units' schedules together.
 */
import * as XLSX from "xlsx";
import { getStandardHolidays } from "@/lib/holidays/standard-holidays";

type Role = "RN" | "LVN" | "CNA";
type Employment = "full_time" | "part_time" | "float" | "per_diem" | "agency";
type PreferredShift = "day" | "night" | "any";

interface SamplePerson {
  first: string;
  last: string;
  role: Role;
  employment: Employment;
  fte: number;
  level: number;
  charge: boolean;
  reliability: number;
  hired: string;
  shift: PreferredShift;
  daysOff: string[];
  /** Per-diem only: the days of the week the person is available. */
  prnDays?: string[];
  weekendExempt?: boolean;
  vto?: boolean;
  notes?: string;
  /** Home unit; Med-Surg when not given. */
  unit?: string;
  /** Other units she is trained for (the Cross-Trained Units column). */
  crossTrained?: string[];
}

const SAMPLE_UNIT = "Med-Surg";
const ICU_UNIT = "ICU";

/** Agency bill rates by role, dollars an hour. */
const AGENCY_RATES: Record<Role, number> = { RN: 85, LVN: 55, CNA: 38 };

/** Whole years from `hired` (YYYY-MM-DD) to `on` (a UTC date), never below 0. */
function fullYears(hired: string, on: Date): number {
  const [y, m, d] = hired.split("-").map(Number);
  let years = on.getUTCFullYear() - y;
  if (
    on.getUTCMonth() + 1 < m ||
    (on.getUTCMonth() + 1 === m && on.getUTCDate() < d)
  ) {
    years -= 1;
  }
  return Math.max(0, years);
}

/**
 * The hourly rate of a sample person, in dollars, to the nearest $0.25. One
 * rule, not a literal per person:
 *
 *   RN   $36 + $2 per competency level above 3 + $0.50 per full year of
 *        service, capped at $45; an ICU RN gets $2 more, capped at $47
 *   LVN  $24 + $0.50 per year, capped at $29 (stored role "LPN")
 *   CNA  $15 + $0.30 per year, capped at $18
 *   float pool: that figure + $4; per diem: that figure x 1.15
 *   agency: the agency's bill rate by role (RN $85, LVN $55, CNA $38)
 *
 * Years of service count to 1 January of the build day's year, not to the day
 * itself, so the rates (and the committed snapshot, which a test compares with
 * the code) change only once a year and not on every build day.
 */
export function sampleHourlyRate(
  person: Pick<SamplePerson, "role" | "employment" | "level" | "hired"> & {
    unit?: string;
  },
  buildDay: Date,
): number {
  if (person.employment === "agency") return AGENCY_RATES[person.role];
  const years = fullYears(
    person.hired,
    new Date(Date.UTC(buildDay.getUTCFullYear(), 0, 1)),
  );
  let rate: number;
  if (person.role === "RN") {
    const icu = person.unit === ICU_UNIT;
    rate = Math.min(
      icu ? 47 : 45,
      36 + 2 * Math.max(0, person.level - 3) + 0.5 * years + (icu ? 2 : 0),
    );
  } else if (person.role === "LVN") {
    rate = Math.min(29, 24 + 0.5 * years);
  } else {
    rate = Math.min(18, 15 + 0.3 * years);
  }
  if (person.employment === "float") rate += 4;
  if (person.employment === "per_diem") rate *= 1.15;
  return Math.round(rate * 4) / 4;
}

const PERSON_DEFAULTS = { charge: false, daysOff: [] as string[] };

function p(
  first: string,
  last: string,
  role: Role,
  employment: Employment,
  fte: number,
  level: number,
  reliability: number,
  hired: string,
  shift: PreferredShift,
  extra: Partial<SamplePerson> = {},
): SamplePerson {
  return {
    ...PERSON_DEFAULTS,
    first,
    last,
    role,
    employment,
    fte,
    level,
    reliability,
    hired,
    shift,
    ...extra,
  };
}

/**
 * The 33 Med-Surg people, in the order they appear on the Staff sheet (the
 * ICU's 13 follow them, below).
 *
 * Sized to the grid (day 2 RN + 1 LVN + 2 CNA, night 2 RN + 1 LVN + 1 CNA;
 * 7 shifts of 12 hours a week, so the weekly need is RN 336 h, LVN 168 h, CNA
 * 252 h). Regular staff (full-time, part-time, float) hold contract hours of
 * 110% of the need or so, with per-diem and agency staff on top as the reserve:
 *
 *   RN   8 full-time + 1 float at 36 h, 2 part-time at 24 h = 372 h (111%)
 *   LVN  4 full-time at 36 h, 2 part-time at 24 h             = 192 h (114%)
 *   CNA  7 full-time (one of them float) at 36 h, 1 part-time = 276 h (110%)
 *
 * Shift preferences are satisfiable: the contract hours of nurses who prefer
 * nights or have no preference cover the night places of their role, and the
 * same for days (hours a week, preferring that shift type or "any"):
 *
 *   RN   nights or any 204 h (places 168 h), days or any 240 h (places 168 h)
 *   LVN  nights or any  96 h (places  84 h), days or any 120 h (places  84 h)
 *   CNA  nights or any 144 h (places  84 h), days or any 204 h (places 168 h)
 *
 * Six RNs are charge-qualified: James Wilson and Carol Ramirez (Level 5), and
 * four at Level 4. Charge duty is one place on every shift; the ones who prefer
 * nights or have no preference (James, Angela, Marcus) hold 108 h against the
 * 84 h of night charge places, and the day side (Carol, Denise, Rebecca,
 * Marcus) 144 h against 84 h. One weekend-exempt nurse (Emily Cooper, a
 * full-time RN who prefers days).
 */
const ROSTER: SamplePerson[] = [
  // Full-time RNs (8): 2 at Level 5, 4 at Level 4 (all charge-qualified), 2 at Level 3
  p("James", "Wilson", "RN", "full_time", 0.9, 5, 5, "2015-06-01", "night", {
    charge: true,
    daysOff: ["Saturday", "Sunday"],
    notes: "Senior charge nurse, prefers nights",
  }),
  p("Carol", "Ramirez", "RN", "full_time", 0.9, 5, 5, "2013-03-18", "day", {
    charge: true,
    daysOff: ["Friday"],
    notes: "Charge nurse",
  }),
  p("Denise", "Walker", "RN", "full_time", 0.9, 4, 4, "2017-08-07", "day", {
    charge: true,
    daysOff: ["Monday"],
  }),
  p("Angela", "Torres", "RN", "full_time", 0.9, 4, 4, "2018-01-22", "night", {
    charge: true,
    daysOff: ["Tuesday"],
  }),
  p("Rebecca", "Hall", "RN", "full_time", 0.9, 4, 5, "2016-10-03", "day", {
    charge: true,
    daysOff: ["Wednesday"],
  }),
  p("Marcus", "Reyes", "RN", "full_time", 0.9, 4, 4, "2019-04-15", "any", {
    charge: true,
    daysOff: ["Thursday"],
    vto: true,
  }),
  p("Kevin", "Turner", "RN", "full_time", 0.9, 3, 4, "2021-02-08", "night", {
    daysOff: ["Sunday"],
    crossTrained: [ICU_UNIT],
    notes: "Cross-trained for the ICU",
  }),
  p("Emily", "Cooper", "RN", "full_time", 0.9, 3, 3, "2022-06-27", "day", {
    daysOff: ["Monday", "Tuesday"],
    weekendExempt: true,
    notes: "Weekend exempt",
  }),
  // Part-time RNs (2)
  p("Tiffany", "Ross", "RN", "part_time", 0.6, 3, 4, "2019-12-02", "day", {
    daysOff: ["Sunday"],
    crossTrained: [ICU_UNIT],
    notes: "Cross-trained for the ICU",
  }),
  p("Brian", "Sanders", "RN", "part_time", 0.6, 3, 3, "2022-09-19", "night", {
    daysOff: ["Saturday"],
  }),
  // Float RN (1, Level 3)
  p("Laura", "Peterson", "RN", "float", 0.9, 3, 4, "2018-05-14", "any", {
    daysOff: ["Thursday"],
    notes: "Float pool",
  }),
  // Per-diem RNs (2)
  p("Olivia", "Bennett", "RN", "per_diem", 0, 3, 4, "2023-05-01", "any", {
    prnDays: ["Mon", "Thu", "Sat"],
    notes: "Per diem",
  }),
  p("Natalie", "Price", "RN", "per_diem", 0, 3, 3, "2024-02-05", "day", {
    prnDays: ["Tue", "Fri", "Sun"],
    notes: "Per diem",
  }),
  // Agency RN (1): booked by the generator only when no staff nurse can cover
  p("Gregory", "Foster", "RN", "agency", 0, 3, 3, "2025-01-06", "any", {
    notes: "Agency nurse",
  }),
  // Full-time LVNs (4)
  p("Brenda", "Jenkins", "LVN", "full_time", 0.9, 3, 4, "2014-09-15", "day", {
    daysOff: ["Monday"],
  }),
  p("Curtis", "Powell", "LVN", "full_time", 0.9, 3, 4, "2016-03-28", "night", {
    daysOff: ["Tuesday"],
  }),
  p("Yolanda", "Long", "LVN", "full_time", 0.9, 3, 5, "2012-07-09", "day", {
    daysOff: ["Wednesday"],
  }),
  p(
    "Raymond",
    "Patterson",
    "LVN",
    "full_time",
    0.9,
    3,
    3,
    "2019-10-21",
    "night",
    {
      daysOff: ["Thursday"],
    },
  ),
  // Part-time LVNs (2)
  p("Tamara", "Hughes", "LVN", "part_time", 0.6, 3, 4, "2020-01-13", "any", {
    daysOff: ["Saturday"],
  }),
  p("Gloria", "Simmons", "LVN", "part_time", 0.6, 2, 3, "2024-06-03", "day", {
    daysOff: ["Sunday"],
  }),
  // Per-diem LVN
  p("Derek", "Washington", "LVN", "per_diem", 0, 3, 4, "2020-08-24", "any", {
    prnDays: ["Mon", "Wed", "Sun"],
    notes: "Per diem",
  }),
  // CNAs
  p("Monica", "Rivera", "CNA", "full_time", 0.9, 2, 4, "2018-11-05", "day", {
    daysOff: ["Monday"],
  }),
  p("Anthony", "Gray", "CNA", "full_time", 0.9, 2, 4, "2019-07-15", "night", {
    daysOff: ["Tuesday"],
  }),
  p("Felicia", "Ward", "CNA", "full_time", 0.9, 2, 5, "2015-02-23", "day", {
    daysOff: ["Wednesday"],
  }),
  p("Lamar", "Butler", "CNA", "full_time", 0.9, 2, 3, "2021-05-17", "night", {
    daysOff: ["Thursday"],
  }),
  p("Crystal", "Murphy", "CNA", "full_time", 0.9, 2, 4, "2022-01-10", "any", {
    daysOff: ["Friday"],
  }),
  p("Dana", "Coleman", "CNA", "part_time", 0.6, 2, 4, "2023-08-14", "day", {
    daysOff: ["Saturday"],
  }),
  p("Isaiah", "Russell", "CNA", "per_diem", 0, 2, 3, "2024-04-22", "any", {
    prnDays: ["Tue", "Fri", "Sat"],
    notes: "Per diem",
  }),
  p("Whitney", "Sullivan", "CNA", "agency", 0, 2, 3, "2025-02-03", "any", {
    notes: "Agency nurse aide",
  }),
  p("Hector", "Morales", "CNA", "float", 0.9, 2, 4, "2020-06-01", "any", {
    daysOff: ["Sunday"],
    notes: "Float pool",
  }),
  p("Renee", "Foster", "CNA", "full_time", 0.9, 2, 4, "2020-09-14", "day", {
    daysOff: ["Tuesday"],
  }),
  // Agency charge RNs (2, Level 4, charge-qualified): the reserve for a week
  // when the unit's own charge nurses are away (founder, 2026-12-02). Two, so
  // a day and a night charge place can be covered in the same week. Last on
  // the roster so nobody else's row moves. Never booked while staff can cover.
  p("Yvonne", "Marsh", "RN", "agency", 0, 4, 4, "2025-03-03", "any", {
    charge: true,
    notes: "Agency charge nurse",
  }),
  p("Zachary", "Nolan", "RN", "agency", 0, 4, 4, "2025-04-07", "any", {
    charge: true,
    notes: "Agency charge nurse",
  }),
];

/** An ICU RN: `p` with the ICU as home unit. */
function icuRn(
  first: string,
  last: string,
  employment: Employment,
  fte: number,
  level: number,
  reliability: number,
  hired: string,
  shift: PreferredShift,
  extra: Partial<SamplePerson> = {},
): SamplePerson {
  return p(
    first,
    last,
    "RN",
    employment,
    fte,
    level,
    reliability,
    hired,
    shift,
    {
      ...extra,
      unit: ICU_UNIT,
    },
  );
}

/**
 * The 13 ICU people, after the Med-Surg ones on the Staff sheet. The ICU is
 * 4 beds with a usual census of 2 to 3; its Normal Census band needs 2 RN on
 * every shift, day and night, and no LVN or CNA (7 shifts of 12 hours a week,
 * so the weekly need is RN 336 h). Only RNs work here, and each has the ICU as
 * home unit (and Naomi Whitaker is also cross-trained for Med-Surg).
 *
 *   RN   9 full-time at 36 h, 2 part-time at 24 h = 372 h (111%)
 *        plus 1 per-diem RN as the reserve
 *
 * Levels: 2 at Level 5 and 4 at Level 4, all six charge-qualified; 3 at Level
 * 3; 2 at Level 2 (they work the ICU only with a Level 4+ on the shift, which
 * the charge nurse provides); the per-diem RN is Level 3; no Level 1.
 *
 * Shift preferences are satisfiable: the contract hours of nurses who prefer
 * nights or have no preference (hours a week) hold 204 h against the 168 h of
 * night places, and those who prefer days or have no preference 204 h against
 * the 168 h of day places:
 *
 *   nights or any  Samuel, Andre, Dominic, Owen and Megan at 36 h = 180 h,
 *                  plus Carlos at 24 h = 204 h
 *   days or any    Priya, Teresa, Vincent, Leah and Megan at 36 h = 180 h,
 *                  plus Shannon at 24 h = 204 h
 *
 * Charge duty is one place on every shift (84 h on nights, 84 h on days):
 * Samuel, Andre and Megan hold 108 h of night-or-any charge hours, and Priya,
 * Teresa, Vincent and Megan 144 h of day-or-any.
 */
const ICU_ROSTER: SamplePerson[] = [
  // Full-time RNs (9): 2 at Level 5, 4 at Level 4 (all charge-qualified), 3 at Level 3
  icuRn("Priya", "Nair", "full_time", 0.9, 5, 5, "2014-05-12", "day", {
    charge: true,
    daysOff: ["Friday"],
    notes: "ICU charge nurse",
  }),
  icuRn("Samuel", "Okafor", "full_time", 0.9, 5, 5, "2016-01-25", "night", {
    charge: true,
    daysOff: ["Monday"],
    notes: "ICU charge nurse, prefers nights",
  }),
  icuRn("Teresa", "Holloway", "full_time", 0.9, 4, 4, "2017-09-11", "day", {
    charge: true,
    daysOff: ["Tuesday"],
  }),
  icuRn("Andre", "Castillo", "full_time", 0.9, 4, 4, "2018-03-05", "night", {
    charge: true,
    daysOff: ["Wednesday"],
  }),
  icuRn("Megan", "Foley", "full_time", 0.9, 4, 5, "2019-08-26", "any", {
    charge: true,
    daysOff: ["Thursday"],
  }),
  icuRn("Vincent", "Alvarez", "full_time", 0.9, 4, 4, "2020-02-17", "day", {
    charge: true,
    daysOff: ["Saturday"],
  }),
  icuRn("Dominic", "Rhodes", "full_time", 0.9, 3, 4, "2021-04-19", "night", {
    daysOff: ["Sunday"],
  }),
  icuRn("Leah", "Hartman", "full_time", 0.9, 3, 3, "2021-09-27", "day", {
    daysOff: ["Wednesday"],
  }),
  icuRn("Owen", "Gallagher", "full_time", 0.9, 3, 4, "2022-05-09", "night", {
    daysOff: ["Friday"],
  }),
  // Part-time RNs (2), both Level 2
  icuRn("Shannon", "Pruitt", "part_time", 0.6, 2, 4, "2023-06-12", "day", {
    daysOff: ["Saturday"],
  }),
  icuRn("Carlos", "Mendez", "part_time", 0.6, 2, 3, "2024-01-29", "night", {
    daysOff: ["Sunday"],
  }),
  // Per-diem RN (1)
  icuRn("Naomi", "Whitaker", "per_diem", 0, 3, 4, "2022-11-07", "any", {
    prnDays: ["Mon", "Wed", "Sat"],
    crossTrained: [SAMPLE_UNIT],
    notes: "Per diem, cross-trained for Med-Surg",
  }),
  // Agency charge RN (1, Level 4, charge-qualified): the ICU's reserve for a
  // shift with no charge nurse or supervisor of its own (founder, 2026-12-02).
  icuRn("Abigail", "Owens", "agency", 0, 4, 4, "2025-03-17", "any", {
    charge: true,
    notes: "Agency charge nurse",
  }),
];

/** Everyone on the Staff sheet, Med-Surg first. */
const ALL_STAFF: SamplePerson[] = [...ROSTER, ...ICU_ROSTER];

const STAFF_HEADERS = [
  "First Name",
  "Last Name",
  "Role",
  "Employment Type",
  "FTE",
  "Hourly Rate",
  "Home Unit",
  "Cross-Trained Units",
  "Competency Level",
  "Charge Nurse Qualified",
  "Reliability Rating",
  "Email",
  "Phone",
  "Hire Date",
  "Weekend Exempt",
  "VTO Available",
  "Notes",
  "Preferred Shift",
  "Preferred Days Off",
  "Max Consecutive Days",
  "Max Hours Per Week",
  "Avoid Weekends",
  "PRN Available Days",
];

function yesNo(value: boolean | undefined): string {
  return value ? "Yes" : "No";
}

function staffRow(
  person: SamplePerson,
  index: number,
  today: Date,
): (string | number)[] {
  const email = `${person.first}.${person.last}@cah.local`.toLowerCase();
  const phone = `325-555-${String(101 + index).padStart(4, "0")}`;
  return [
    person.first,
    person.last,
    person.role,
    person.employment,
    person.fte,
    sampleHourlyRate(person, today),
    person.unit ?? SAMPLE_UNIT,
    (person.crossTrained ?? []).join(", "),
    person.level,
    yesNo(person.charge),
    person.reliability,
    email,
    phone,
    person.hired,
    yesNo(person.weekendExempt),
    yesNo(person.vto),
    person.notes ?? "",
    person.shift,
    person.daysOff.join(", "),
    3,
    40,
    "No",
    person.employment === "per_diem" ? (person.prnDays ?? []).join(", ") : "",
  ];
}

/** YYYY-MM-DD of `today` (read in UTC) moved by `days` calendar days. */
function dateOffset(today: Date, days: number): string {
  const d = new Date(
    Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() + days,
    ),
  );
  return d.toISOString().slice(0, 10);
}

/**
 * The staff left out of the short-staffed sample (`buildSampleWorkbook` with
 * `shortStaffed`), by full name: posts the hospital has not filled. Kevin
 * Turner and Emily Cooper are the two full-time Med-Surg RNs who are not
 * charge-qualified, so Med-Surg runs 72 h a week short of RN contract hours
 * (300 h against a need of 336 h). Per-diem RNs fill the gap with no overtime,
 * and who works which of those shifts is where Fairness Optimized and Cost
 * Optimized differ (docs/DECISIONS.md, 2026-11-30 and 2026-12-12).
 */
export const SHORT_STAFFED_VACANCIES: readonly string[] = [
  "Kevin Turner",
  "Emily Cooper",
];

/**
 * The staff left out of the sample the app hands out (`buildSampleWorkbook`
 * with `trimmed`: the import page's download and its committed snapshot), by
 * full name: two Med-Surg LVNs and one ICU RN. With them, regular staff hold
 * about 11% more contract hours than the shifts need, nothing is left to save,
 * and the first schedule shows one option. Without them a few shifts go to
 * per-diem nurses, and Fairness Optimized and Cost Optimized differ.
 *
 * No Med-Surg RN is left out: with one RN fewer, the unit's day charge nurses
 * work three or four weekends of four on the card named Fairness (measured,
 * docs/DECISIONS.md, 2026-12-27). Nobody here is charge-qualified,
 * cross-trained, weekend exempt or ICU Level 2, so every rule the demo shows
 * stays visible (src/__tests__/integration/demo-sample-two-options.test.ts).
 * The full roster stays the default of `buildSampleWorkbook`, because many
 * tests are measured on it.
 */
export const DEMO_LEFT_OUT: readonly string[] = [
  "Brenda Jenkins",
  "Tamara Hughes",
  "Leah Hartman",
];

/**
 * What the sample the app hands out (`trimmed`) changes on the rows it keeps,
 * by full name:
 *  - Emily Cooper, the weekend-exempt RN, is part-time: she fills fewer
 *    weekday places, so the others need fewer weekends to reach their hours;
 *  - Naomi Whitaker, the ICU's per-diem RN, offers five days, so a week of
 *    leave goes to her and not to agency.
 */
export const DEMO_CHANGES: Readonly<
  Record<string, Partial<Pick<SamplePerson, "employment" | "fte" | "prnDays">>>
> = {
  "Emily Cooper": { employment: "part_time", fte: 0.6 },
  "Naomi Whitaker": { prnDays: ["Mon", "Tue", "Wed", "Thu", "Sat"] },
};

/**
 * The demo hospital as an .xlsx buffer in the import template's layout, with
 * leave and holiday dates placed relative to `today`.
 *
 * `shortStaffed` leaves out the people named in SHORT_STAFFED_VACANCIES (their
 * Staff rows and their own Staff Leave rows); everything else, every other
 * person's row included (phone numbers and rates too), is the default sample.
 * `trimmed` is the sample the app hands out: the people in DEMO_LEFT_OUT are
 * left out the same way, DEMO_CHANGES is applied, and the pending week of
 * vacation Brenda Jenkins has on the full roster is Yolanda Long's, so there is
 * still an LVN's request to approve in a demo.
 */
export function buildSampleWorkbook(
  today: Date,
  opts: { shortStaffed?: boolean; trimmed?: boolean } = {},
): Buffer<ArrayBuffer> {
  const workbook = XLSX.utils.book_new();
  const leftOut = [
    ...(opts.shortStaffed ? SHORT_STAFFED_VACANCIES : []),
    ...(opts.trimmed ? DEMO_LEFT_OUT : []),
  ];
  const isPresent = (first: string, last: string) =>
    !leftOut.includes(`${first} ${last}`);
  const asHandedOut = (person: SamplePerson): SamplePerson =>
    opts.trimmed
      ? { ...person, ...DEMO_CHANGES[`${person.first} ${person.last}`] }
      : person;

  const staffSheet = XLSX.utils.aoa_to_sheet([
    STAFF_HEADERS,
    // The row index is the person's place in the full roster, so a vacancy
    // does not change anyone else's phone number.
    ...ALL_STAFF.flatMap((person, i) =>
      isPresent(person.first, person.last)
        ? [staffRow(asHandedOut(person), i, today)]
        : [],
    ),
  ]);
  XLSX.utils.book_append_sheet(workbook, staffSheet, "Staff");

  const unitsSheet = XLSX.utils.aoa_to_sheet([
    [
      "Name",
      "Description",
      "Min Staff Day",
      "Min Staff Night",
      "Target Weekends Per Nurse Per Schedule",
      "Min Holidays Per Nurse Per Year",
    ],
    [
      SAMPLE_UNIT,
      "Medical-Surgical and Swing Bed, 21 beds, usual census 8 to 12",
      3,
      2,
      3,
      1,
    ],
    [ICU_UNIT, "Intensive Care, 4 beds, usual census 2 to 3", 2, 2, 3, 1],
  ]);
  XLSX.utils.book_append_sheet(workbook, unitsSheet, "Units");

  const year = today.getUTCFullYear();
  const holidays = [
    ...getStandardHolidays(year),
    ...getStandardHolidays(year + 1),
  ];
  const holidaysSheet = XLSX.utils.aoa_to_sheet([
    ["Name", "Date"],
    ...holidays.map((h) => [h.name, h.date]),
  ]);
  XLSX.utils.book_append_sheet(workbook, holidaysSheet, "Holidays");

  const bandsSheet = XLSX.utils.aoa_to_sheet([
    [
      "Name",
      "Unit",
      "Color",
      "Min Patients",
      "Max Patients",
      "Required RNs",
      "Required LVNs",
      "Required CNAs",
      "Night RNs",
      "Night LVNs",
      "Night CNAs",
      "Required Charge",
      "Ratio",
    ],
    ["Low Census", SAMPLE_UNIT, "blue", 1, 5, 1, 1, 1, 1, 1, 0, 1, "6:1"],
    ["Normal Census", SAMPLE_UNIT, "green", 6, 12, 2, 1, 2, 2, 1, 1, 1, "6:1"],
    ["High Census", SAMPLE_UNIT, "yellow", 13, 18, 3, 1, 2, 3, 1, 1, 1, "6:1"],
    ["Critical Census", SAMPLE_UNIT, "red", 19, 21, 3, 2, 3, 3, 2, 2, 1, "6:1"],
    // The ICU's grid is the same by day and by night: night columns blank.
    ["Low Census", ICU_UNIT, "blue", 1, 1, 1, 0, 0, "", "", "", 1, "2:1"],
    ["Normal Census", ICU_UNIT, "green", 2, 3, 2, 0, 0, "", "", "", 1, "2:1"],
    ["High Census", ICU_UNIT, "yellow", 4, 4, 3, 0, 0, "", "", "", 1, "2:1"],
  ]);
  XLSX.utils.book_append_sheet(workbook, bandsSheet, "Census Bands");

  const leaveRows: string[][] = [
    [
      "Kevin",
      "Turner",
      "vacation",
      dateOffset(today, 9),
      dateOffset(today, 13),
      "approved",
      "Family trip",
    ],
    [
      "Crystal",
      "Murphy",
      "sick",
      dateOffset(today, 3),
      dateOffset(today, 4),
      "approved",
      "Flu",
    ],
    [
      ...(opts.trimmed ? ["Yolanda", "Long"] : ["Brenda", "Jenkins"]),
      "vacation",
      dateOffset(today, 20),
      dateOffset(today, 27),
      "pending",
      "Week away",
    ],
    [
      "Denise",
      "Walker",
      "personal",
      dateOffset(today, 16),
      dateOffset(today, 16),
      "pending",
      "Family event",
    ],
    [
      "Dominic",
      "Rhodes",
      "vacation",
      dateOffset(today, 9),
      dateOffset(today, 13),
      "approved",
      "Family visit",
    ],
  ];
  const leaveSheet = XLSX.utils.aoa_to_sheet([
    [
      "First Name",
      "Last Name",
      "Leave Type",
      "Start Date",
      "End Date",
      "Status",
      "Reason",
    ],
    ...leaveRows.filter(([first, last]) => isPresent(first, last)),
  ]);
  XLSX.utils.book_append_sheet(workbook, leaveSheet, "Staff Leave");

  return XLSX.write(workbook, {
    type: "buffer",
    bookType: "xlsx",
  }) as Buffer<ArrayBuffer>;
}
