/**
 * The vacancy roster: the demo workbook with eight vacancies (six in
 * Med-Surg, two in ICU) and a reserve of nine extra nurses (per-diem RNs, an
 * agency LVN and an agency ICU RN), no extra leave. Ported from the stress
 * run's roster A (2026-12-13), where the Fairness build's agency hand-back put
 * one charge nurse on most weekends.
 */
import * as XLSX from "xlsx";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";

type Row = (string | number)[];

interface Added {
  /** The existing staff row copied (first and last name). */
  like: string;
  first: string;
  last: string;
  /** Columns to set on the copy, by header. */
  set?: Record<string, string | number>;
}

/** Med-Surg: 3 of 8 full-time RNs (one charge), 1 LVN, 2 CNAs; ICU: 2 RNs (one charge). */
export const VACANCIES = [
  "Kevin Turner",
  "Emily Cooper",
  "James Wilson",
  "Brenda Jenkins",
  "Anthony Gray",
  "Monica Rivera",
  "Andre Castillo",
  "Dominic Rhodes",
];

const ALL_DAYS = "Mon, Tue, Wed, Thu, Fri, Sat, Sun";

export const RESERVE: Added[] = [
  {
    like: "Olivia Bennett",
    first: "Paula",
    last: "Diaz",
    set: { "PRN Available Days": "Mon, Wed, Fri, Sun" },
  },
  {
    like: "Olivia Bennett",
    first: "Quinn",
    last: "Ellis",
    set: { "PRN Available Days": "Tue, Thu, Sat" },
  },
  {
    like: "Natalie Price",
    first: "Rosa",
    last: "Flores",
    set: { "PRN Available Days": ALL_DAYS, "Preferred Shift": "any" },
  },
  {
    like: "Derek Washington",
    first: "Sonia",
    last: "Grant",
    set: { "PRN Available Days": "Tue, Thu, Sat, Sun" },
  },
  {
    like: "Isaiah Russell",
    first: "Tomas",
    last: "Hale",
    set: { "PRN Available Days": "Mon, Wed, Fri" },
  },
  {
    like: "Isaiah Russell",
    first: "Uma",
    last: "Iyer",
    set: { "PRN Available Days": ALL_DAYS },
  },
  {
    like: "Gregory Foster",
    first: "Victor",
    last: "Jones",
    set: { Role: "LVN", "Hourly Rate": 55 },
  },
  {
    like: "Naomi Whitaker",
    first: "Wendy",
    last: "Klein",
    set: { "PRN Available Days": "Fri, Sat, Sun, Mon" },
  },
  {
    like: "Gregory Foster",
    first: "Xavier",
    last: "Lopez",
    set: { "Home Unit": "ICU" },
  },
];

/**
 * The sample workbook for `today` with VACANCIES removed (their leave rows
 * too) and RESERVE added, each a copy of an existing row with its own name,
 * email and phone.
 */
export function vacancyRosterWorkbook(today: Date): Buffer {
  const wb = XLSX.read(buildSampleWorkbook(today), { type: "buffer" });
  const staff = XLSX.utils.sheet_to_json(wb.Sheets["Staff"], {
    header: 1,
    defval: "",
  }) as Row[];
  const header = staff[0] as string[];
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`no column ${name}`);
    return i;
  };
  const nameOf = (r: Row) => `${r[0]} ${r[1]}`;
  const body = staff.slice(1);
  for (const n of VACANCIES)
    if (!body.some((r) => nameOf(r) === n)) throw new Error(`no staff ${n}`);
  const kept = body.filter((r) => !VACANCIES.includes(nameOf(r)));
  const added = RESERVE.map((a, i) => {
    const tpl = body.find((r) => nameOf(r) === a.like);
    if (!tpl) throw new Error(`no template ${a.like}`);
    const r = [...tpl];
    r[0] = a.first;
    r[1] = a.last;
    r[col("Email")] = `${a.first}.${a.last}@cah.local`.toLowerCase();
    r[col("Phone")] = `325-555-${String(900 + i).padStart(4, "0")}`;
    for (const [k, v] of Object.entries(a.set ?? {})) r[col(k)] = v;
    return r;
  });
  wb.Sheets["Staff"] = XLSX.utils.aoa_to_sheet([header, ...kept, ...added]);

  const leave = XLSX.utils.sheet_to_json(wb.Sheets["Staff Leave"], {
    header: 1,
    defval: "",
  }) as Row[];
  wb.Sheets["Staff Leave"] = XLSX.utils.aoa_to_sheet([
    leave[0],
    ...leave.slice(1).filter((r) => !VACANCIES.includes(nameOf(r))),
  ]);
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
