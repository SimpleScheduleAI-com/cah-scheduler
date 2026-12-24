import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { NotAgreed } from "@/lib/swap/swap-agreement";

/**
 * Whose agreement a swap waits for, in the manager's approval window, and the
 * way to record it for a nurse who said yes in person. Recording asks once more
 * and never approves the swap.
 */
export function AgreementPanel({
  notAgreed,
  confirming,
  saving,
  onAsk,
  onCancel,
  onConfirm,
}: {
  notAgreed: NotAgreed;
  /** The nurse whose agreement is about to be recorded. */
  confirming: string | null;
  saving: boolean;
  onAsk: (staffId: string) => void;
  onCancel: () => void;
  onConfirm: (staffId: string) => void;
}) {
  return (
    <Alert className="border-amber-500 bg-amber-50 dark:bg-amber-950/20">
      <AlertTitle className="line-clamp-none">{notAgreed.message}</AlertTitle>
      <AlertDescription className="text-foreground">
        {notAgreed.waitingFor.map(({ staffId, name }) =>
          confirming === staffId ? (
            <div key={staffId} className="mt-2 space-y-2">
              <p>{`Only do this if ${name} told you so.`}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={saving}
                  onClick={() => onConfirm(staffId)}
                >
                  {saving ? "Saving…" : `Yes, ${name} agreed`}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={onCancel}
                >
                  Go back
                </Button>
              </div>
            </div>
          ) : (
            <Button
              key={staffId}
              size="sm"
              variant="outline"
              className="mt-2"
              disabled={saving}
              onClick={() => onAsk(staffId)}
            >
              {`Record that ${name} agreed`}
            </Button>
          ),
        )}
      </AlertDescription>
    </Alert>
  );
}
