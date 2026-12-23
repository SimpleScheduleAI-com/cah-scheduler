import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/**
 * What approving a swap would do, in the manager's approval window. The
 * sentences come from GET /api/swap-requests/[id]/validate (`swapPreview`,
 * `openSwapPreview`), so the window says what the approval will do.
 */
export function ApprovalPreview({
  openRequest,
  effects,
  notes,
}: {
  openRequest: boolean;
  effects: string[];
  notes: string[];
}) {
  return (
    <div className="space-y-3">
      <Alert
        className={
          openRequest
            ? "border-amber-500 bg-amber-50 dark:bg-amber-950/20"
            : "border-green-500 bg-green-50 dark:bg-green-950/20"
        }
      >
        <AlertTitle>
          {openRequest
            ? "Nobody has taken this shift yet"
            : "No safety rule is broken"}
        </AlertTitle>
        <AlertDescription className="text-foreground">
          {effects.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </AlertDescription>
      </Alert>
      {notes.length > 0 && (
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
