import * as XLSX from "xlsx";
import { matchUnitName } from "@/lib/units/names";
import { parseHourlyRate } from "@/lib/cost/rate";

// Types for imported data
export interface StaffImport {
  firstName: string;
  lastName: string;
  role: "RN" | "LPN" | "CNA";
  employmentType: "full_time" | "part_time" | "per_diem" | "float" | "agency";
  fte: number;
  /** Dollars per hour; null when the column is missing, blank or invalid. */
  hourlyRate: number | null;
  homeUnit: string | null;
  crossTrainedUnits: string[];
  icuCompetencyLevel: number;
  isChargeNurseQualified: boolean;
  reliabilityRating: number;
  email: string | null;
  phone: string | null;
  hireDate: string;
  weekendExempt: boolean;
  voluntaryFlexAvailable: boolean;
  notes: string | null;
  // Staff preferences
  preferredShift: "day" | "night" | "any";
  preferredDaysOff: string[];
  maxConsecutiveDays: number;
  maxHoursPerWeek: number;
  avoidWeekends: boolean;
  /**
   * Days of week this PRN/per_diem staff is generally available.
   * Full day names: "Sunday", "Monday", …, "Saturday".
   * Empty for non-per_diem staff.
   */
  prnAvailableDays: string[];
}

export interface UnitImport {
  name: string;
  description: string | null;
  minStaffDay: number;
  minStaffNight: number;
  weekendShiftsRequired: number;
  holidayShiftsRequired: number;
}

export interface HolidayImport {
  name: string;
  date: string;
  year: number;
}

export interface CensusBandImport {
  name: string;
  unit: string;
  color?: "blue" | "green" | "yellow" | "red";
  minPatients: number;
  maxPatients: number;
  requiredRNs: number;
  requiredLPNs: number;
  requiredCNAs: number;
  /** Night numbers; null = same as the day number (blank or missing column). */
  requiredRNsNight: number | null;
  requiredLPNsNight: number | null;
  requiredCNAsNight: number | null;
  requiredChargeNurses: number;
  patientToNurseRatio: string;
}

export interface LeaveImport {
  firstName: string;
  lastName: string;
  leaveType:
    | "vacation"
    | "sick"
    | "maternity"
    | "medical"
    | "personal"
    | "bereavement"
    | "other";
  startDate: string;
  endDate: string;
  status: "pending" | "approved" | "denied";
  reason: string | null;
}

export interface ValidationError {
  sheet: string;
  row: number;
  message: string;
}

export interface ValidationWarning {
  sheet: string;
  row: number;
  message: string;
}

export interface ImportResult {
  staff: StaffImport[];
  units: UnitImport[];
  holidays: HolidayImport[];
  censusBands: CensusBandImport[];
  leaves: LeaveImport[];
  errors: ValidationError[];
  warnings: ValidationWarning[];
}

// Valid enum values
// LVN is the Texas name for the LPN license; it is stored as "LPN".
const VALID_ROLES = ["RN", "LPN", "LVN", "CNA"];
const VALID_EMPLOYMENT_TYPES = [
  "full_time",
  "part_time",
  "per_diem",
  "float",
  "agency",
];
const VALID_PREFERRED_SHIFTS = ["day", "night", "any"];
const VALID_LEAVE_TYPES = [
  "vacation",
  "sick",
  "maternity",
  "medical",
  "personal",
  "bereavement",
  "other",
];
const VALID_LEAVE_STATUSES = ["pending", "approved", "denied"];
const VALID_DAYS_OF_WEEK = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];

// Helper to parse Yes/No to boolean
function parseBoolean(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const lower = value.toLowerCase().trim();
    return lower === "yes" || lower === "true" || lower === "1";
  }
  return false;
}

// Helper to parse number with default
function parseNumber(
  value: unknown,
  defaultValue: number,
  min?: number,
  max?: number,
): number {
  if (value === undefined || value === null || value === "")
    return defaultValue;
  const num = typeof value === "number" ? value : parseFloat(String(value));
  if (isNaN(num)) return defaultValue;
  if (min !== undefined && num < min) return min;
  if (max !== undefined && num > max) return max;
  return num;
}

// Helper to parse comma-separated list
function parseCommaSeparated(value: unknown): string[] {
  if (!value || typeof value !== "string") return [];
  return value
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// Helper to format date to YYYY-MM-DD; today when there is no readable date
function formatDate(value: unknown): string {
  return readDate(value) ?? new Date().toISOString().split("T")[0];
}

/** The date as YYYY-MM-DD; null when it is blank or cannot be read as a date. */
function readDate(value: unknown): string | null {
  if (!value) return null;

  // If it's an Excel date number
  if (typeof value === "number") {
    const date = XLSX.SSF.parse_date_code(value);
    if (date) {
      return `${date.y}-${String(date.m).padStart(2, "0")}-${String(date.d).padStart(2, "0")}`;
    }
  }

  // If it's a string, try to parse it
  if (typeof value === "string") {
    const trimmed = value.trim();
    // Check if it's already in YYYY-MM-DD format
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    // Try to parse other formats
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      return parsed.toISOString().split("T")[0];
    }
  }

  return null;
}

// Map abbreviated and full day names to full capitalized day names
const PRN_DAY_ABBREV_MAP: Record<string, string> = {
  sun: "Sunday",
  sunday: "Sunday",
  mon: "Monday",
  monday: "Monday",
  tue: "Tuesday",
  tuesday: "Tuesday",
  wed: "Wednesday",
  wednesday: "Wednesday",
  thu: "Thursday",
  thursday: "Thursday",
  fri: "Friday",
  friday: "Friday",
  sat: "Saturday",
  saturday: "Saturday",
};

/**
 * Parse the "PRN Available Days" cell value into an array of full day names.
 * Accepts: "All", "Weekdays", "Weekends", or a comma-separated list of
 * abbreviated or full day names (e.g. "Mon, Wed, Fri" or "Monday, Friday").
 */
function parsePRNAvailableDays(value: unknown): string[] {
  if (!value || typeof value !== "string") return [];
  const raw = value.trim().toLowerCase();
  if (!raw) return [];
  if (raw === "all")
    return [
      "Sunday",
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
    ];
  if (raw === "weekdays")
    return ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
  if (raw === "weekends") return ["Saturday", "Sunday"];
  return raw
    .split(",")
    .map((d) => PRN_DAY_ABBREV_MAP[d.trim()])
    .filter((d): d is string => d !== undefined);
}

// Helper to normalize employment type
function normalizeEmploymentType(value: string): string {
  const lower = value.toLowerCase().trim().replace(/[\s-]/g, "_");
  // Map common variations
  const mappings: Record<string, string> = {
    fulltime: "full_time",
    full_time: "full_time",
    parttime: "part_time",
    part_time: "part_time",
    per_diem: "per_diem",
    perdiem: "per_diem",
    prn: "per_diem",
    float: "float",
    float_pool: "float",
    agency: "agency",
  };
  return mappings[lower] || lower;
}

// The header spellings the Staff sheet's hourly rate is read from.
const RATE_HEADERS = ["Hourly Rate", "HourlyRate", "hourly_rate"];

const NO_RATE_COLUMN_WARNING =
  'The Staff sheet has no "Hourly Rate" column: every hourly rate will be blank after this import.';

// Parse Staff sheet
function parseStaffSheet(
  sheet: XLSX.WorkSheet,
  errors: ValidationError[],
  warnings: ValidationWarning[],
  // Names on the workbook's Units sheet; null when the workbook has no Units
  // sheet, in which case unit names are stored as typed.
  unitNames: readonly string[] | null,
): StaffImport[] {
  const data = XLSX.utils.sheet_to_json(sheet, { defval: "" }) as Record<
    string,
    unknown
  >[];
  const staff: StaffImport[] = [];

  // A Staff sheet without any hourly rate column (a workbook exported before
  // rates existed) imports as before, every rate blank: say so once. With
  // defval, every header is a key of every row.
  if (data.length > 0 && !RATE_HEADERS.some((header) => header in data[0])) {
    warnings.push({
      sheet: "Staff",
      row: 0,
      message: NO_RATE_COLUMN_WARNING,
    });
  }

  data.forEach((row, index) => {
    const rowNum = index + 2; // Excel rows are 1-indexed, plus header row

    // Get values with flexible column name matching
    const firstName = String(
      row["First Name"] ?? row["FirstName"] ?? row["first_name"] ?? "",
    ).trim();
    const lastName = String(
      row["Last Name"] ?? row["LastName"] ?? row["last_name"] ?? "",
    ).trim();
    const roleRaw = String(row["Role"] ?? row["role"] ?? "");
    const roleUpper = roleRaw.trim().toUpperCase();
    const role = (roleUpper === "LVN" ? "LPN" : roleUpper) as
      "RN" | "LPN" | "CNA";
    const employmentTypeRaw = String(
      row["Employment Type"] ??
        row["EmploymentType"] ??
        row["employment_type"] ??
        "",
    );
    const employmentType = normalizeEmploymentType(employmentTypeRaw);

    // Validate required fields
    if (!firstName) {
      errors.push({
        sheet: "Staff",
        row: rowNum,
        message: "First Name is required",
      });
      return;
    }
    if (!lastName) {
      errors.push({
        sheet: "Staff",
        row: rowNum,
        message: "Last Name is required",
      });
      return;
    }
    if (!roleUpper || !VALID_ROLES.includes(roleUpper)) {
      errors.push({
        sheet: "Staff",
        row: rowNum,
        message: `Invalid Role "${roleRaw}". Must be RN, LVN, or CNA`,
      });
      return;
    }
    if (!employmentType || !VALID_EMPLOYMENT_TYPES.includes(employmentType)) {
      errors.push({
        sheet: "Staff",
        row: rowNum,
        message: `Invalid Employment Type "${employmentTypeRaw}". Must be full_time, part_time, per_diem, float, or agency`,
      });
      return;
    }

    // Parse optional fields
    const fte = parseNumber(row["FTE"] ?? row["fte"], 1.0, 0, 1);
    // The hourly rate is optional. A bad value (text, below 0, above 500) is
    // left blank with a warning; the row still imports.
    const hourlyRateRaw =
      row[RATE_HEADERS[0]] ?? row[RATE_HEADERS[1]] ?? row[RATE_HEADERS[2]];
    const parsedRate = parseHourlyRate(hourlyRateRaw);
    let hourlyRate: number | null = null;
    if (parsedRate.ok) {
      hourlyRate = parsedRate.rate;
    } else {
      warnings.push({
        sheet: "Staff",
        row: rowNum,
        message: `Staff row ${rowNum} (${firstName} ${lastName}): hourly rate "${String(hourlyRateRaw).trim()}" is not a number between 0 and 500, so it was left blank`,
      });
    }
    // A typed unit is matched against the Units sheet ignoring case and
    // surrounding spaces and stored under the unit's own name; one that is not
    // on the sheet is stored as typed, with a warning.
    const resolveUnit = (typed: string): string => {
      if (unitNames === null) return typed;
      const matched = matchUnitName(typed, unitNames);
      if (matched !== null) return matched;
      warnings.push({
        sheet: "Staff",
        row: rowNum,
        message: `Staff row ${rowNum} (${firstName} ${lastName}): unit "${typed}" is not on the Units sheet`,
      });
      return typed;
    };
    const homeUnitTyped =
      String(
        row["Home Unit"] ?? row["HomeUnit"] ?? row["home_unit"] ?? "",
      ).trim() || null;
    const homeUnit = homeUnitTyped === null ? null : resolveUnit(homeUnitTyped);
    const crossTrainedUnits = parseCommaSeparated(
      row["Cross-Trained Units"] ??
        row["CrossTrainedUnits"] ??
        row["cross_trained_units"],
    ).map(resolveUnit);
    const competencyLevel = parseNumber(
      row["Competency Level"] ??
        row["CompetencyLevel"] ??
        row["competency_level"] ??
        row["ICU Competency Level"],
      3,
      1,
      5,
    );
    const isChargeNurseQualified = parseBoolean(
      row["Charge Nurse Qualified"] ??
        row["ChargeNurseQualified"] ??
        row["charge_nurse_qualified"],
    );
    const reliabilityRating = parseNumber(
      row["Reliability Rating"] ??
        row["ReliabilityRating"] ??
        row["reliability_rating"],
      3,
      1,
      5,
    );
    const email = String(row["Email"] ?? row["email"] ?? "").trim() || null;
    const phone = String(row["Phone"] ?? row["phone"] ?? "").trim() || null;
    // A blank hire date stays blank (1.35.1). It used to become the day of the
    // import, and nobody is scheduled before her hire date.
    const hireDateRaw = row["Hire Date"] ?? row["HireDate"] ?? row["hire_date"];
    const hireDate = readDate(hireDateRaw) ?? "";
    if (!hireDate && String(hireDateRaw ?? "").trim())
      warnings.push({
        sheet: "Staff",
        row: rowNum,
        message: `Staff row ${rowNum} (${firstName} ${lastName}): hire date "${String(hireDateRaw).trim()}" is not a date, so it was left blank`,
      });
    const weekendExempt = parseBoolean(
      row["Weekend Exempt"] ?? row["WeekendExempt"] ?? row["weekend_exempt"],
    );
    const voluntaryFlexAvailable = parseBoolean(
      row["VTO Available"] ??
        row["VTOAvailable"] ??
        row["vto_available"] ??
        row["Voluntary Flex Available"],
    );
    const notes = String(row["Notes"] ?? row["notes"] ?? "").trim() || null;

    // Parse staff preference fields
    const preferredShiftRaw = String(
      row["Preferred Shift"] ??
        row["PreferredShift"] ??
        row["preferred_shift"] ??
        "any",
    )
      .toLowerCase()
      .trim();
    const preferredShift = VALID_PREFERRED_SHIFTS.includes(preferredShiftRaw)
      ? preferredShiftRaw
      : "any";

    // Parse preferred days off - comma-separated list of day names
    const preferredDaysOffRaw = parseCommaSeparated(
      row["Preferred Days Off"] ??
        row["PreferredDaysOff"] ??
        row["preferred_days_off"],
    );
    const preferredDaysOff = preferredDaysOffRaw
      .map((day) => {
        const normalized = day.toLowerCase().trim();
        // Find matching day and return properly capitalized version
        const validDay = VALID_DAYS_OF_WEEK.find((d) => d === normalized);
        return validDay
          ? validDay.charAt(0).toUpperCase() + validDay.slice(1)
          : null;
      })
      .filter((day): day is string => day !== null);

    const maxConsecutiveDays = parseNumber(
      row["Max Consecutive Days"] ??
        row["MaxConsecutiveDays"] ??
        row["max_consecutive_days"],
      3,
      1,
      7,
    );
    const maxHoursPerWeek = parseNumber(
      row["Max Hours Per Week"] ??
        row["MaxHoursPerWeek"] ??
        row["max_hours_per_week"],
      40,
      8,
      60,
    );
    const avoidWeekends = parseBoolean(
      row["Avoid Weekends"] ?? row["AvoidWeekends"] ?? row["avoid_weekends"],
    );

    // PRN available days — only relevant for per_diem employment type
    const prnAvailableDays =
      employmentType === "per_diem"
        ? parsePRNAvailableDays(
            row["PRN Available Days"] ??
              row["PRNAvailableDays"] ??
              row["prn_available_days"],
          )
        : [];

    // Add warnings for missing optional data
    if (!homeUnit) {
      warnings.push({
        sheet: "Staff",
        row: rowNum,
        message: `No Home Unit specified for ${firstName} ${lastName}`,
      });
    }
    // Unit Qualification: a nurse with no home unit and no cross-training
    // qualifies for no unit (agency staff are exempt from the rule).
    if (
      !homeUnit &&
      crossTrainedUnits.length === 0 &&
      employmentType !== "agency"
    ) {
      warnings.push({
        sheet: "Staff",
        row: rowNum,
        message: `Staff row ${rowNum} (${firstName} ${lastName}): no home unit and no cross-trained unit, so this person cannot be scheduled anywhere`,
      });
    }

    staff.push({
      firstName,
      lastName,
      role,
      employmentType: employmentType as StaffImport["employmentType"],
      fte,
      hourlyRate,
      homeUnit,
      crossTrainedUnits,
      icuCompetencyLevel: competencyLevel,
      isChargeNurseQualified,
      reliabilityRating,
      email,
      phone,
      hireDate,
      weekendExempt,
      voluntaryFlexAvailable,
      notes,
      // Staff preferences
      preferredShift: preferredShift as StaffImport["preferredShift"],
      preferredDaysOff,
      maxConsecutiveDays,
      maxHoursPerWeek,
      avoidWeekends,
      prnAvailableDays,
    });
  });

  return staff;
}

// Parse Units sheet
function parseUnitsSheet(
  sheet: XLSX.WorkSheet,
  errors: ValidationError[],
  warnings: ValidationWarning[],
): UnitImport[] {
  const data = XLSX.utils.sheet_to_json(sheet, { defval: "" }) as Record<
    string,
    unknown
  >[];
  const units: UnitImport[] = [];

  data.forEach((row, index) => {
    const rowNum = index + 2;

    const name = String(
      row["Name"] ?? row["name"] ?? row["Unit Name"] ?? "",
    ).trim();
    const description =
      String(row["Description"] ?? row["description"] ?? "").trim() || null;
    const minStaffDay = parseNumber(
      row["Min Staff Day"] ?? row["MinStaffDay"] ?? row["min_staff_day"],
      0,
    );
    const minStaffNight = parseNumber(
      row["Min Staff Night"] ?? row["MinStaffNight"] ?? row["min_staff_night"],
      0,
    );
    const weekendShiftsRequired = parseNumber(
      row["Target Weekends Per Nurse Per Schedule"] ??
        row["Min Weekends Per Nurse Per Schedule"] ??
        row["Weekend Shifts Required"] ??
        row["WeekendShiftsRequired"],
      3,
      0,
    );
    const holidayShiftsRequired = parseNumber(
      row["Min Holidays Per Nurse Per Year"] ??
        row["Holiday Shifts Required"] ??
        row["HolidayShiftsRequired"],
      1,
      0,
    );

    // Validate required fields
    if (!name) {
      errors.push({ sheet: "Units", row: rowNum, message: "Name is required" });
      return;
    }
    if (minStaffDay <= 0) {
      errors.push({
        sheet: "Units",
        row: rowNum,
        message: "Min Staff Day must be greater than 0",
      });
      return;
    }
    if (minStaffNight <= 0) {
      errors.push({
        sheet: "Units",
        row: rowNum,
        message: "Min Staff Night must be greater than 0",
      });
      return;
    }

    units.push({
      name,
      description,
      minStaffDay,
      minStaffNight,
      weekendShiftsRequired,
      holidayShiftsRequired,
    });
  });

  return units;
}

// Parse Holidays sheet
function parseHolidaysSheet(
  sheet: XLSX.WorkSheet,
  errors: ValidationError[],
  warnings: ValidationWarning[],
): HolidayImport[] {
  const data = XLSX.utils.sheet_to_json(sheet, { defval: "" }) as Record<
    string,
    unknown
  >[];
  const holidays: HolidayImport[] = [];

  data.forEach((row, index) => {
    const rowNum = index + 2;

    const name = String(
      row["Name"] ?? row["name"] ?? row["Holiday Name"] ?? "",
    ).trim();
    const dateRaw = row["Date"] ?? row["date"];

    // Validate required fields
    if (!name) {
      errors.push({
        sheet: "Holidays",
        row: rowNum,
        message: "Name is required",
      });
      return;
    }
    if (!dateRaw) {
      errors.push({
        sheet: "Holidays",
        row: rowNum,
        message: "Date is required",
      });
      return;
    }

    const date = formatDate(dateRaw);
    const year = parseInt(date.split("-")[0], 10);

    if (isNaN(year)) {
      errors.push({
        sheet: "Holidays",
        row: rowNum,
        message: `Invalid date format: ${dateRaw}`,
      });
      return;
    }

    holidays.push({
      name,
      date,
      year,
    });
  });

  return holidays;
}

// A night staffing number: blank or missing = null (same as day); otherwise a
// whole number, zero or more. `invalid` is set for anything else.
function parseNightCount(value: unknown): {
  value: number | null;
  invalid: boolean;
} {
  if (value === undefined || value === null)
    return { value: null, invalid: false };
  if (typeof value === "string" && value.trim() === "")
    return { value: null, invalid: false };
  const num = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(num) || num < 0) return { value: null, invalid: true };
  return { value: num, invalid: false };
}

// The first of several alias cells that holds a value. sheet_to_json is read
// with defval "", so a blank primary header cell comes back as "" (not
// undefined) and `??` would let it shadow a filled alias column.
function firstFilled(...values: unknown[]): unknown {
  return values.find(
    (v) => v !== undefined && v !== null && String(v).trim() !== "",
  );
}

// Parse Census Bands sheet
function parseCensusBandsSheet(
  sheet: XLSX.WorkSheet,
  errors: ValidationError[],
  warnings: ValidationWarning[],
  // Names on the workbook's Units sheet; null when the workbook has no Units
  // sheet, in which case a typed unit is kept as typed.
  unitNames: readonly string[] | null,
): CensusBandImport[] {
  const data = XLSX.utils.sheet_to_json(sheet, { defval: "" }) as Record<
    string,
    unknown
  >[];
  const bands: CensusBandImport[] = [];

  data.forEach((row, index) => {
    const rowNum = index + 2;

    const name = String(
      row["Name"] ?? row["name"] ?? row["Band Name"] ?? "",
    ).trim();
    const unitTyped = String(row["Unit"] ?? row["unit"] ?? "").trim();
    const colorRaw = String(
      row["Color"] ?? row["Tier"] ?? row["color"] ?? row["tier"] ?? "",
    )
      .toLowerCase()
      .trim();
    const VALID_COLORS = ["blue", "green", "yellow", "red"];
    const color = VALID_COLORS.includes(colorRaw)
      ? (colorRaw as "blue" | "green" | "yellow" | "red")
      : undefined;
    const minPatients = parseNumber(
      firstFilled(row["Min Patients"], row["MinPatients"], row["min_patients"]),
      0,
    );
    const maxPatients = parseNumber(
      firstFilled(row["Max Patients"], row["MaxPatients"], row["max_patients"]),
      0,
    );
    const requiredRNs = parseNumber(
      firstFilled(row["Required RNs"], row["RequiredRNs"], row["required_rns"]),
      1,
    );
    const requiredLPNs = parseNumber(
      firstFilled(
        row["Required LPNs"],
        row["Required LVNs"],
        row["RequiredLPNs"],
        row["required_lpns"],
      ),
      0,
    );
    const requiredCNAs = parseNumber(
      firstFilled(
        row["Required CNAs"],
        row["RequiredCNAs"],
        row["required_cnas"],
      ),
      0,
    );
    const nightRNs = parseNightCount(
      firstFilled(row["Night RNs"], row["NightRNs"]),
    );
    const nightLPNs = parseNightCount(
      firstFilled(row["Night LVNs"], row["Night LPNs"], row["NightLPNs"]),
    );
    const nightCNAs = parseNightCount(
      firstFilled(row["Night CNAs"], row["NightCNAs"]),
    );
    const requiredChargeNurses = parseNumber(
      row["Required Charge"] ??
        row["RequiredCharge"] ??
        row["required_charge_nurses"],
      1,
    );
    const patientToNurseRatio = String(
      row["Ratio"] ??
        row["Patient Ratio"] ??
        row["patient_to_nurse_ratio"] ??
        "2:1",
    ).trim();

    // Validate required fields
    if (!name) {
      errors.push({
        sheet: "Census Bands",
        row: rowNum,
        message: "Name is required",
      });
      return;
    }
    if (minPatients < 0) {
      errors.push({
        sheet: "Census Bands",
        row: rowNum,
        message: "Min Patients must be >= 0",
      });
      return;
    }
    if (maxPatients < minPatients) {
      errors.push({
        sheet: "Census Bands",
        row: rowNum,
        message: "Max Patients must be >= Min Patients",
      });
      return;
    }

    const badNight = (
      [
        ["Night RNs", nightRNs],
        ["Night LVNs", nightLPNs],
        ["Night CNAs", nightCNAs],
      ] as const
    ).find(([, n]) => n.invalid);
    if (badNight) {
      errors.push({
        sheet: "Census Bands",
        row: rowNum,
        message: `${badNight[0]} must be a whole number, 0 or more (or blank for the same as day)`,
      });
      return;
    }

    // Match the Unit column against the Units sheet (ignoring case and
    // surrounding spaces). A blank Unit belongs to the workbook's only unit;
    // with several units, or one that is not on the sheet, the row is skipped.
    let unit: string | null;
    if (unitNames === null) {
      unit = unitTyped === "" ? null : unitTyped;
    } else if (unitTyped === "" && unitNames.length === 1) {
      unit = unitNames[0];
    } else {
      unit = matchUnitName(unitTyped, unitNames);
    }
    if (unit === null) {
      warnings.push({
        sheet: "Census Bands",
        row: rowNum,
        message: `Census Bands row ${rowNum}: unit "${unitTyped}" is not on the Units sheet`,
      });
      return;
    }

    bands.push({
      name,
      unit,
      color,
      minPatients,
      maxPatients,
      requiredRNs,
      requiredLPNs,
      requiredCNAs,
      requiredRNsNight: nightRNs.value,
      requiredLPNsNight: nightLPNs.value,
      requiredCNAsNight: nightCNAs.value,
      requiredChargeNurses,
      patientToNurseRatio,
    });
  });

  return bands;
}

// Parse Staff Leave sheet
function parseLeaves(
  sheet: XLSX.WorkSheet,
  errors: ValidationError[],
  warnings: ValidationWarning[],
): LeaveImport[] {
  const data = XLSX.utils.sheet_to_json(sheet, { defval: "" }) as Record<
    string,
    unknown
  >[];
  const leaves: LeaveImport[] = [];

  data.forEach((row, index) => {
    const rowNum = index + 2;

    const firstName = String(
      row["First Name"] ?? row["FirstName"] ?? row["first_name"] ?? "",
    ).trim();
    const lastName = String(
      row["Last Name"] ?? row["LastName"] ?? row["last_name"] ?? "",
    ).trim();
    const leaveTypeRaw = String(
      row["Leave Type"] ?? row["LeaveType"] ?? row["leave_type"] ?? "",
    )
      .toLowerCase()
      .trim();
    const startDateRaw =
      row["Start Date"] ?? row["StartDate"] ?? row["start_date"];
    const endDateRaw = row["End Date"] ?? row["EndDate"] ?? row["end_date"];
    const statusRaw = String(row["Status"] ?? row["status"] ?? "pending")
      .toLowerCase()
      .trim();
    const reason = String(row["Reason"] ?? row["reason"] ?? "").trim() || null;

    if (!firstName) {
      errors.push({
        sheet: "Staff Leave",
        row: rowNum,
        message: "First Name is required",
      });
      return;
    }
    if (!lastName) {
      errors.push({
        sheet: "Staff Leave",
        row: rowNum,
        message: "Last Name is required",
      });
      return;
    }
    if (!leaveTypeRaw || !VALID_LEAVE_TYPES.includes(leaveTypeRaw)) {
      errors.push({
        sheet: "Staff Leave",
        row: rowNum,
        message: `Invalid Leave Type "${leaveTypeRaw}". Must be one of: ${VALID_LEAVE_TYPES.join(", ")}`,
      });
      return;
    }
    if (!startDateRaw) {
      errors.push({
        sheet: "Staff Leave",
        row: rowNum,
        message: "Start Date is required",
      });
      return;
    }
    if (!endDateRaw) {
      errors.push({
        sheet: "Staff Leave",
        row: rowNum,
        message: "End Date is required",
      });
      return;
    }

    const status: LeaveImport["status"] = VALID_LEAVE_STATUSES.includes(
      statusRaw,
    )
      ? (statusRaw as LeaveImport["status"])
      : "pending";
    if (!VALID_LEAVE_STATUSES.includes(statusRaw)) {
      warnings.push({
        sheet: "Staff Leave",
        row: rowNum,
        message: `Unknown status "${statusRaw}", defaulting to "pending"`,
      });
    }

    leaves.push({
      firstName,
      lastName,
      leaveType: leaveTypeRaw as LeaveImport["leaveType"],
      startDate: formatDate(startDateRaw),
      endDate: formatDate(endDateRaw),
      status,
      reason,
    });
  });

  return leaves;
}

// Main parse function
export function parseExcelFile(buffer: ArrayBuffer): ImportResult {
  const errors: ValidationError[] = [];
  const warnings: ValidationWarning[] = [];

  // Read the workbook
  const workbook = XLSX.read(buffer, { type: "array" });

  // Get sheet names
  const sheetNames = workbook.SheetNames;

  // Find sheets (case-insensitive)
  const staffSheetName = sheetNames.find((n) => n.toLowerCase() === "staff");
  const unitsSheetName = sheetNames.find((n) => n.toLowerCase() === "units");
  const holidaysSheetName = sheetNames.find(
    (n) => n.toLowerCase() === "holidays",
  );
  const censusBandsSheetName = sheetNames.find(
    (n) =>
      n.toLowerCase() === "census bands" || n.toLowerCase() === "censusbands",
  );
  const leavesSheetName = sheetNames.find(
    (n) =>
      n.toLowerCase() === "staff leave" ||
      n.toLowerCase() === "staffleave" ||
      n.toLowerCase() === "leaves",
  );

  // Parse each sheet
  let staff: StaffImport[] = [];
  let units: UnitImport[] = [];
  let holidays: HolidayImport[] = [];
  let censusBands: CensusBandImport[] = [];
  let leaves: LeaveImport[] = [];

  // The Units sheet is read first (into its own lists, appended after the
  // staff messages below so the message order is unchanged) because staff and
  // census band rows are matched against its unit names.
  const unitErrors: ValidationError[] = [];
  const unitWarnings: ValidationWarning[] = [];
  if (unitsSheetName) {
    units = parseUnitsSheet(
      workbook.Sheets[unitsSheetName],
      unitErrors,
      unitWarnings,
    );
  }
  const unitNames = unitsSheetName ? units.map((u) => u.name) : null;

  if (staffSheetName) {
    staff = parseStaffSheet(
      workbook.Sheets[staffSheetName],
      errors,
      warnings,
      unitNames,
    );
  } else {
    warnings.push({
      sheet: "Staff",
      row: 0,
      message: "No 'Staff' sheet found - no staff will be imported",
    });
  }

  errors.push(...unitErrors);
  warnings.push(...unitWarnings);
  if (!unitsSheetName) {
    warnings.push({
      sheet: "Units",
      row: 0,
      message: "No 'Units' sheet found - no units will be imported",
    });
  }

  if (holidaysSheetName) {
    holidays = parseHolidaysSheet(
      workbook.Sheets[holidaysSheetName],
      errors,
      warnings,
    );
  } else {
    warnings.push({
      sheet: "Holidays",
      row: 0,
      message: "No 'Holidays' sheet found - no holidays will be imported",
    });
  }

  if (censusBandsSheetName) {
    censusBands = parseCensusBandsSheet(
      workbook.Sheets[censusBandsSheetName],
      errors,
      warnings,
      unitNames,
    );
  }
  // Census bands are optional - if not provided, defaults will be created

  // Staff Leave sheet is optional - silently skip if not present (backwards compatible)
  if (leavesSheetName) {
    leaves = parseLeaves(workbook.Sheets[leavesSheetName], errors, warnings);
  }

  return {
    staff,
    units,
    holidays,
    censusBands,
    leaves,
    errors,
    warnings,
  };
}

// Generate a sample Excel template
export function generateTemplate(): ArrayBuffer {
  const workbook = XLSX.utils.book_new();

  // Staff sheet
  const staffHeaders = [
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
  // 25 staff: 12 FT RNs + 3 PT RNs + 3 PRN RNs + 2 float + 2 agency + 3 CNAs
  // Columns: FirstName, LastName, Role, EmploymentType, FTE, HourlyRate, HomeUnit, CrossTrained,
  //          CompetencyLevel, ChargeNurseQualified, ReliabilityRating, Email, Phone,
  //          HireDate, WeekendExempt, VTOAvailable, Notes,
  //          PreferredShift, PreferredDaysOff, MaxConsecutiveDays, MaxHoursPerWeek,
  //          AvoidWeekends, PRNAvailableDays
  const staffRows = [
    // ── Full-time RNs (12) ────────────────────────────────────────────────────
    [
      "Maria",
      "Garcia",
      "RN",
      "full_time",
      1.0,
      42,
      "ICU",
      "ER",
      4,
      "Yes",
      5,
      "maria.garcia@hospital.com",
      "555-0101",
      "2018-03-15",
      "No",
      "No",
      "Lead charge nurse",
      "day",
      "Saturday, Sunday",
      4,
      40,
      "No",
      "",
    ],
    [
      "James",
      "Wilson",
      "RN",
      "full_time",
      1.0,
      45,
      "ICU",
      "",
      5,
      "Yes",
      5,
      "james.wilson@hospital.com",
      "555-0102",
      "2015-06-01",
      "No",
      "No",
      "Senior charge — nights",
      "night",
      "Saturday, Sunday",
      4,
      40,
      "No",
      "",
    ],
    [
      "Sarah",
      "Johnson",
      "RN",
      "full_time",
      1.0,
      39,
      "ICU",
      "",
      3,
      "No",
      4,
      "sarah.johnson@hospital.com",
      "555-0103",
      "2020-09-10",
      "No",
      "No",
      "",
      "day",
      "Saturday, Sunday",
      4,
      40,
      "No",
      "",
    ],
    [
      "Michael",
      "Brown",
      "RN",
      "full_time",
      1.0,
      39.5,
      "ICU",
      "",
      3,
      "No",
      4,
      "michael.brown@hospital.com",
      "555-0104",
      "2019-11-20",
      "No",
      "No",
      "",
      "night",
      "Saturday, Sunday",
      4,
      40,
      "No",
      "",
    ],
    [
      "Jennifer",
      "Davis",
      "RN",
      "full_time",
      1.0,
      42.5,
      "ICU",
      "ER",
      4,
      "Yes",
      4,
      "jennifer.davis@hospital.com",
      "555-0105",
      "2017-04-05",
      "No",
      "No",
      "Charge nurse backup",
      "day",
      "Saturday, Sunday",
      4,
      40,
      "No",
      "",
    ],
    [
      "Robert",
      "Williams",
      "RN",
      "full_time",
      1.0,
      38,
      "ICU",
      "",
      2,
      "No",
      3,
      "robert.williams@hospital.com",
      "555-0106",
      "2022-01-15",
      "No",
      "No",
      "",
      "day",
      "Saturday, Sunday",
      4,
      40,
      "No",
      "",
    ],
    [
      "Ashley",
      "Jones",
      "RN",
      "full_time",
      1.0,
      38.5,
      "ICU",
      "",
      3,
      "No",
      4,
      "ashley.jones@hospital.com",
      "555-0107",
      "2021-07-01",
      "No",
      "No",
      "",
      "night",
      "Saturday, Sunday",
      4,
      40,
      "No",
      "",
    ],
    [
      "Kevin",
      "Taylor",
      "RN",
      "full_time",
      1.0,
      39,
      "ICU",
      "",
      3,
      "No",
      4,
      "kevin.taylor@hospital.com",
      "555-0108",
      "2020-03-22",
      "No",
      "No",
      "",
      "day",
      "Monday, Tuesday",
      4,
      40,
      "No",
      "",
    ],
    [
      "Emily",
      "Anderson",
      "RN",
      "full_time",
      1.0,
      38.5,
      "ICU",
      "",
      3,
      "No",
      3,
      "emily.anderson@hospital.com",
      "555-0109",
      "2021-08-15",
      "No",
      "No",
      "",
      "night",
      "Wednesday, Thursday",
      4,
      40,
      "No",
      "",
    ],
    [
      "David",
      "Martinez",
      "RN",
      "full_time",
      1.0,
      39.5,
      "ICU",
      "",
      3,
      "No",
      4,
      "david.martinez@hospital.com",
      "555-0110",
      "2019-05-10",
      "No",
      "No",
      "",
      "night",
      "Monday, Tuesday",
      4,
      40,
      "No",
      "",
    ],
    [
      "Lisa",
      "Thomas",
      "RN",
      "full_time",
      1.0,
      43,
      "ICU",
      "Med-Surg",
      4,
      "Yes",
      5,
      "lisa.thomas@hospital.com",
      "555-0111",
      "2016-09-01",
      "No",
      "Yes",
      "Charge nurse — flex",
      "any",
      "Friday, Saturday",
      4,
      40,
      "No",
      "",
    ],
    [
      "William",
      "Jackson",
      "RN",
      "full_time",
      1.0,
      38.5,
      "ICU",
      "",
      3,
      "No",
      3,
      "william.jackson@hospital.com",
      "555-0112",
      "2021-02-14",
      "No",
      "No",
      "",
      "day",
      "Saturday, Sunday",
      4,
      40,
      "No",
      "",
    ],
    // ── Part-time RNs (3) ─────────────────────────────────────────────────────
    [
      "Rachel",
      "White",
      "RN",
      "part_time",
      0.6,
      38.5,
      "ICU",
      "",
      3,
      "No",
      4,
      "rachel.white@hospital.com",
      "555-0201",
      "2021-10-01",
      "No",
      "No",
      "",
      "day",
      "Sunday",
      3,
      40,
      "No",
      "",
    ],
    [
      "Christopher",
      "Harris",
      "RN",
      "part_time",
      0.6,
      38,
      "ICU",
      "",
      3,
      "No",
      4,
      "christopher.harris@hospital.com",
      "555-0202",
      "2022-03-01",
      "No",
      "No",
      "",
      "night",
      "Sunday",
      3,
      40,
      "No",
      "",
    ],
    [
      "Lauren",
      "Adams",
      "RN",
      "part_time",
      0.8,
      39,
      "ICU",
      "",
      3,
      "No",
      3,
      "lauren.adams@hospital.com",
      "555-0203",
      "2020-06-15",
      "No",
      "No",
      "",
      "day",
      "",
      4,
      40,
      "No",
      "",
    ],
    // ── PRN / Per-diem RNs (3) ────────────────────────────────────────────────
    [
      "Patricia",
      "Clark",
      "RN",
      "per_diem",
      0.0,
      43,
      "ICU",
      "",
      3,
      "No",
      4,
      "patricia.clark@hospital.com",
      "555-0301",
      "2023-03-01",
      "No",
      "No",
      "PRN — Mon/Wed/Fri",
      "any",
      "",
      3,
      40,
      "No",
      "Mon, Wed, Fri",
    ],
    [
      "Amanda",
      "Rodriguez",
      "RN",
      "per_diem",
      0.0,
      43,
      "ICU",
      "",
      2,
      "No",
      3,
      "amanda.rodriguez@hospital.com",
      "555-0302",
      "2023-07-01",
      "No",
      "No",
      "PRN — weekends",
      "any",
      "",
      3,
      40,
      "No",
      "Weekends",
    ],
    [
      "Carlos",
      "Nguyen",
      "RN",
      "per_diem",
      0.0,
      43.75,
      "ICU",
      "",
      3,
      "No",
      4,
      "carlos.nguyen@hospital.com",
      "555-0303",
      "2022-11-01",
      "No",
      "No",
      "PRN — weekdays",
      "any",
      "",
      3,
      40,
      "No",
      "Weekdays",
    ],
    // ── Float Pool (2) ────────────────────────────────────────────────────────
    [
      "Jessica",
      "Moore",
      "RN",
      "float",
      1.0,
      43,
      "ICU",
      "ER, Med-Surg",
      3,
      "No",
      4,
      "jessica.moore@hospital.com",
      "555-0401",
      "2020-01-10",
      "No",
      "No",
      "Float pool",
      "any",
      "Saturday, Sunday",
      4,
      40,
      "No",
      "",
    ],
    [
      "Brandon",
      "Scott",
      "RN",
      "float",
      1.0,
      42.5,
      "ICU",
      "Med-Surg",
      3,
      "No",
      3,
      "brandon.scott@hospital.com",
      "555-0402",
      "2021-05-20",
      "No",
      "No",
      "Float pool",
      "any",
      "Saturday, Sunday",
      4,
      40,
      "No",
      "",
    ],
    // ── Agency RNs (2) ────────────────────────────────────────────────────────
    [
      "Michelle",
      "Kim",
      "RN",
      "agency",
      0.0,
      85,
      "ICU",
      "",
      2,
      "No",
      3,
      "michelle.kim@agency.com",
      "555-0501",
      "2024-01-01",
      "No",
      "No",
      "Agency nurse",
      "any",
      "",
      4,
      60,
      "No",
      "",
    ],
    [
      "Nathan",
      "Parker",
      "RN",
      "agency",
      0.0,
      85,
      "ICU",
      "",
      2,
      "No",
      3,
      "nathan.parker@agency.com",
      "555-0502",
      "2024-01-01",
      "No",
      "No",
      "Agency nurse",
      "any",
      "",
      4,
      60,
      "No",
      "",
    ],
    // ── CNAs (3) — competency 2 required for ICU assignment ───────────────────
    [
      "Marcus",
      "Thompson",
      "CNA",
      "full_time",
      1.0,
      16.5,
      "ICU",
      "",
      2,
      "No",
      4,
      "marcus.thompson@hospital.com",
      "555-0601",
      "2021-09-01",
      "No",
      "No",
      "",
      "day",
      "Saturday, Sunday",
      4,
      40,
      "No",
      "",
    ],
    [
      "Stephanie",
      "Clark",
      "CNA",
      "full_time",
      1.0,
      16.25,
      "ICU",
      "",
      2,
      "No",
      3,
      "stephanie.clark@hospital.com",
      "555-0602",
      "2022-04-01",
      "No",
      "No",
      "",
      "night",
      "Saturday, Sunday",
      4,
      40,
      "No",
      "",
    ],
    [
      "Rachel",
      "Martinez",
      "CNA",
      "part_time",
      0.5,
      16,
      "ICU",
      "",
      2,
      "No",
      3,
      "rachel.martinez@hospital.com",
      "555-0603",
      "2023-01-15",
      "No",
      "No",
      "",
      "any",
      "",
      3,
      40,
      "No",
      "",
    ],
  ];
  const staffSheet = XLSX.utils.aoa_to_sheet([staffHeaders, ...staffRows]);
  XLSX.utils.book_append_sheet(workbook, staffSheet, "Staff");

  // Units sheet
  // Note: "Target Weekends Per Nurse Per Schedule" is a per-nurse fairness target (how many
  // weekends each nurse should work per 6-week schedule period), not a per-shift minimum.
  // Excess assignments beyond this target generate soft violations; shortfall does not.
  // "Min Holidays Per Nurse Per Year" is the annual holiday fairness target per nurse.
  const unitsHeaders = [
    "Name",
    "Description",
    "Min Staff Day",
    "Min Staff Night",
    "Target Weekends Per Nurse Per Schedule",
    "Min Holidays Per Nurse Per Year",
  ];
  const unitsExample = [
    "ICU",
    "Intensive Care Unit - 12 bed critical care",
    "4",
    "3",
    "3",
    "1",
  ];
  const unitsSheet = XLSX.utils.aoa_to_sheet([unitsHeaders, unitsExample]);
  XLSX.utils.book_append_sheet(workbook, unitsSheet, "Units");

  // Holidays sheet
  const holidaysHeaders = ["Name", "Date"];
  const holidaysExamples = [
    ["New Year's Day", "2026-01-01"],
    ["Christmas Day", "2026-12-25"],
  ];
  const holidaysSheet = XLSX.utils.aoa_to_sheet([
    holidaysHeaders,
    ...holidaysExamples,
  ]);
  XLSX.utils.book_append_sheet(workbook, holidaysSheet, "Holidays");

  // Census Bands sheet — 4 tiers for ICU
  const censusBandsHeaders = [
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
  ];
  // The three Night columns are optional: blank = same as day.
  const censusBandsExamples = [
    ["Low Census", "ICU", "blue", 1, 4, 2, 0, 0, "", "", "", 1, "2:1"],
    ["Normal Census", "ICU", "green", 5, 8, 4, 0, 0, "", "", "", 1, "2:1"],
    ["High Census", "ICU", "yellow", 9, 10, 5, 0, 0, "", "", "", 1, "2:1"],
    ["Critical Census", "ICU", "red", 11, 12, 6, 0, 0, "", "", "", 1, "2:1"],
  ];
  const censusBandsSheet = XLSX.utils.aoa_to_sheet([
    censusBandsHeaders,
    ...censusBandsExamples,
  ]);
  XLSX.utils.book_append_sheet(workbook, censusBandsSheet, "Census Bands");

  // Staff Leave sheet — 7 sample rows, one per leave type, spanning March–June 2026
  const staffLeaveHeaders = [
    "First Name",
    "Last Name",
    "Leave Type",
    "Start Date",
    "End Date",
    "Status",
    "Reason",
  ];
  const staffLeaveExamples = [
    [
      "Maria",
      "Garcia",
      "vacation",
      "2026-03-09",
      "2026-03-13",
      "approved",
      "Spring break",
    ],
    [
      "Patricia",
      "Clark",
      "sick",
      "2026-03-23",
      "2026-03-24",
      "approved",
      "Flu",
    ],
    [
      "Sarah",
      "Johnson",
      "maternity",
      "2026-04-01",
      "2026-06-30",
      "approved",
      "Maternity leave",
    ],
    [
      "Michael",
      "Brown",
      "medical",
      "2026-04-20",
      "2026-04-24",
      "pending",
      "Scheduled procedure",
    ],
    [
      "Jennifer",
      "Davis",
      "personal",
      "2026-05-04",
      "2026-05-04",
      "pending",
      "Family event",
    ],
    [
      "Robert",
      "Wilson",
      "bereavement",
      "2026-05-18",
      "2026-05-20",
      "approved",
      "Bereavement",
    ],
    [
      "Lisa",
      "Martinez",
      "other",
      "2026-06-08",
      "2026-06-09",
      "pending",
      "Other reason",
    ],
  ];
  const staffLeaveSheet = XLSX.utils.aoa_to_sheet([
    staffLeaveHeaders,
    ...staffLeaveExamples,
  ]);
  XLSX.utils.book_append_sheet(workbook, staffLeaveSheet, "Staff Leave");

  // Generate buffer
  const buffer = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
  return buffer;
}
