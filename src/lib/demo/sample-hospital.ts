/**
 * The demo hospital: a Texas-style 21-bed Medical-Surgical and Swing Bed unit,
 * written as an .xlsx workbook in the import template's layout.
 *
 * Pure: no database access and no clock reads. Everything that depends on the
 * current date (leave and holidays) is computed from the `today` argument, so
 * the same `today` always gives the same workbook. Names are fictional, except
 * the two demo logins (James Wilson, Olivia Bennett) that
 * src/lib/auth/provision-users.ts binds to staff rows by name.
 *
 * The roster is sized so the schedule generator can staff every shift of a
 * 6-week schedule at the Normal Census band (by day 2 RN, 1 LVN, 2 CNA; by
 * night 2 RN, 1 LVN, 1 CNA) with no agency staff. A test
 * (src/__tests__/integration/sample-workbook.test.ts) holds it to that.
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
  /** Per-diem only: three weekdays the person is available. */
  prnDays?: string[];
  weekendExempt?: boolean;
  vto?: boolean;
  notes?: string;
}

const SAMPLE_UNIT = "Med-Surg";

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
 * The 31 people, in the order they appear on the Staff sheet.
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
  }),
  p("Emily", "Cooper", "RN", "full_time", 0.9, 3, 3, "2022-06-27", "day", {
    daysOff: ["Monday", "Tuesday"],
    weekendExempt: true,
    notes: "Weekend exempt",
  }),
  // Part-time RNs (2)
  p("Tiffany", "Ross", "RN", "part_time", 0.6, 3, 4, "2019-12-02", "day", {
    daysOff: ["Sunday"],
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
  // Agency RN (1): a safety net for the manager, never used by the generator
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
];

const STAFF_HEADERS = [
  "First Name",
  "Last Name",
  "Role",
  "Employment Type",
  "FTE",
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

function staffRow(person: SamplePerson, index: number): (string | number)[] {
  const email = `${person.first}.${person.last}@cah.local`.toLowerCase();
  const phone = `325-555-${String(101 + index).padStart(4, "0")}`;
  return [
    person.first,
    person.last,
    person.role,
    person.employment,
    person.fte,
    SAMPLE_UNIT,
    "",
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
 * The demo hospital as an .xlsx buffer in the import template's layout, with
 * leave and holiday dates placed relative to `today`.
 */
export function buildSampleWorkbook(today: Date): Buffer<ArrayBuffer> {
  const workbook = XLSX.utils.book_new();

  const staffSheet = XLSX.utils.aoa_to_sheet([
    STAFF_HEADERS,
    ...ROSTER.map(staffRow),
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
  ]);
  XLSX.utils.book_append_sheet(workbook, bandsSheet, "Census Bands");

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
      "Brenda",
      "Jenkins",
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
  ]);
  XLSX.utils.book_append_sheet(workbook, leaveSheet, "Staff Leave");

  return XLSX.write(workbook, {
    type: "buffer",
    bookType: "xlsx",
  }) as Buffer<ArrayBuffer>;
}
