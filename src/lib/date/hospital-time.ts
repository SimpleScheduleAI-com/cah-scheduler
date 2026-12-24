/**
 * "Now at the hospital". The server may run on UTC, where an evening in Texas is
 * already tomorrow, so whether a shift is over is asked of the hospital's clock:
 * the time zone in HOSPITAL_TIME_ZONE, US Central when it is not set.
 */
import { addDays } from "@/lib/date/week";

const DEFAULT_ZONE = "America/Chicago";

function clockIn(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

function hospitalClock(): Intl.DateTimeFormat {
  const zone = process.env.HOSPITAL_TIME_ZONE || DEFAULT_ZONE;
  try {
    return clockIn(zone);
  } catch {
    console.error(
      `[hospital-time] HOSPITAL_TIME_ZONE "${zone}" is not a time zone; using ${DEFAULT_ZONE}`,
    );
    return clockIn(DEFAULT_ZONE);
  }
}

/** The date and time on the hospital's wall clock, YYYY-MM-DDTHH:MM. */
export function hospitalNow(now: Date = new Date()): string {
  const part = Object.fromEntries(
    hospitalClock()
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}`;
}

/** Today at the hospital, YYYY-MM-DD. */
export function hospitalToday(now: Date = new Date()): string {
  return hospitalNow(now).slice(0, 10);
}

/** Whether a shift has started: from the minute of its start time, on the hospital's wall clock. */
export function shiftHasStarted(
  shift: { date: string; startTime: string },
  now: Date = new Date(),
): boolean {
  return hospitalNow(now) >= `${shift.date}T${shift.startTime}`;
}

/**
 * Whether a shift is over: its start plus its length, on the hospital's wall
 * clock. A night shift is not over at midnight, and it ends at its usual hour on
 * the nights the clocks change.
 */
export function shiftHasEnded(
  shift: { date: string; startTime: string; durationHours: number },
  now: Date = new Date(),
): boolean {
  const [hours, minutes] = shift.startTime.split(":").map(Number);
  const end = hours * 60 + minutes + Math.round(shift.durationHours * 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  const endDate = addDays(shift.date, Math.floor(end / 1440));
  const endTime = `${pad(Math.floor((end % 1440) / 60))}:${pad(end % 60)}`;
  return hospitalNow(now) >= `${endDate}T${endTime}`;
}
