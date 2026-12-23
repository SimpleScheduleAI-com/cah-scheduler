/**
 * Why the availability was not saved, in the server's own words, next to the
 * save button. It stays until the next save: a toast is gone in three seconds,
 * too short to read a list of dates.
 */
export function SaveRefusedNote({
  message,
  daysPutBack,
}: {
  message: string | null;
  /** The scheduled days were marked again in the calendar. */
  daysPutBack: boolean;
}) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="w-full space-y-1 rounded-md border border-red-300 bg-red-50 p-3 text-sm break-words dark:border-red-700 dark:bg-red-950/50"
    >
      <p className="font-semibold">Availability not saved</p>
      <p>{message}</p>
      {daysPutBack && (
        <p>
          Those days are marked again in the calendar. Save once more to keep
          the other changes.
        </p>
      )}
    </div>
  );
}
