/**
 * The "Generate this schedule again?" question is answered on the schedule page
 * and the run is started by the variants page. The yes is kept here, in the
 * memory of the open app, for one start: an address that is typed, refreshed or
 * shared cannot carry it, so the variants page then asks by itself.
 */
let confirmedFor: string | null = null;

export function confirmReplace(scheduleId: string) {
  confirmedFor = scheduleId;
}

/** Whether the manager said yes for this schedule. The answer is used up. */
export function takeReplaceConfirmed(scheduleId: string): boolean {
  const yes = confirmedFor === scheduleId;
  confirmedFor = null;
  return yes;
}
