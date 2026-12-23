import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/**
 * What approving a swap would do, in the manager's approval window. The
 * sentences come from GET /api/swap-requests/[id]/validate (`swapPreview`,
 * `openSwapPreview`), so the window says what the approval will do. With a note
 * to read, the heading does not say that all is well.
 */
export function ApprovalPreview({
  openRequest,
  effects,
  notes,
  notAccepted,
}: {
  openRequest: boolean;
  effects: string[];
  notes: string[];
  /** Said first when the colleague has not answered the request yet. */
  notAccepted?: string | null;
}) {
  const hasNotes = notes.length > 0;
  const heading = openRequest
    ? "Nobody has taken this shift yet"
    : hasNotes
      ? "No rule blocks this swap, but read the note below"
      : "No safety rule is broken";
  return (
    <div className="space-y-3">
      {notAccepted && (
        <Alert className="border-amber-500 bg-amber-50 dark:bg-amber-950/20">
          <AlertTitle>{notAccepted}</AlertTitle>
        </Alert>
      )}
      <Alert
        className={
          openRequest || hasNotes
            ? "border-amber-500 bg-amber-50 dark:bg-amber-950/20"
            : "border-green-500 bg-green-50 dark:bg-green-950/20"
        }
      >
        <AlertTitle>{heading}</AlertTitle>
        <AlertDescription className="text-foreground">
          {effects.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </AlertDescription>
      </Alert>
      {hasNotes && (
        <Alert className="border-amber-500 bg-amber-50 dark:bg-amber-950/20">
          <AlertTitle>Before you approve</AlertTitle>
          <AlertDescription className="text-foreground">
            {notes.map((text) => (
              <p key={text}>{text}</p>
            ))}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
