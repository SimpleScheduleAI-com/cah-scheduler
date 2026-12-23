import { Button } from "@/components/ui/button";

/** The nurse who asked for a swap takes her request back. It asks once more. */
export function WithdrawRequest({
  colleague,
  confirming,
  saving,
  onAsk,
  onCancel,
  onConfirm,
}: {
  /** The colleague she asked; null for an open request. */
  colleague: string | null;
  confirming: boolean;
  saving: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!confirming)
    return (
      <Button variant="outline" size="sm" disabled={saving} onClick={onAsk}>
        Withdraw request
      </Button>
    );
  return (
    <div className="w-full space-y-2 rounded-md border p-3 text-sm">
      <p>
        {`Withdraw this request? You keep your shift.${colleague ? ` ${colleague} will be told.` : ""}`}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="destructive"
          size="sm"
          disabled={saving}
          onClick={onConfirm}
        >
          {saving ? "Withdrawing…" : "Yes, withdraw"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={saving}
          onClick={onCancel}
        >
          Keep request
        </Button>
      </div>
    </div>
  );
}
