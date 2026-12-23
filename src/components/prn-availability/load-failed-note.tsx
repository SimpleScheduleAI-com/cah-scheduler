import { Button } from "@/components/ui/button";

/** Shown in place of the calendar when the saved days could not be read. */
export function LoadFailedNote({ onRetry }: { onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="w-full space-y-3 rounded-md border border-red-300 bg-red-50 p-3 text-sm dark:border-red-700 dark:bg-red-950/50"
    >
      <p>
        The saved days could not be loaded. To keep them safe, nothing can be
        changed until they are.
      </p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
