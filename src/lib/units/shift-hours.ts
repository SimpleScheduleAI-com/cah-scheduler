const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

function minutesOf(time: string): number | null {
  const m = TIME_PATTERN.exec(time);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Hours between two "HH:MM" times. An end earlier than the start means the
 * shift ends the next day (19:00 to 07:00 is 12). Equal times give 0 and are
 * refused by validateShiftTimes. Malformed times give NaN.
 */
export function shiftHours(startTime: string, endTime: string): number {
  const start = minutesOf(startTime);
  const end = minutesOf(endTime);
  if (start === null || end === null) return NaN;
  const minutes = end >= start ? end - start : end + 24 * 60 - start;
  return Math.round((minutes / 60) * 100) / 100;
}

/** The message to show for unusable shift times, or null when they are fine. */
export function validateShiftTimes(
  startTime: unknown,
  endTime: unknown,
): string | null {
  if (
    typeof startTime !== "string" ||
    typeof endTime !== "string" ||
    minutesOf(startTime) === null ||
    minutesOf(endTime) === null
  ) {
    return "Enter times as HH:MM.";
  }
  if (startTime === endTime) return "Start and end time cannot be the same.";
  return null;
}
