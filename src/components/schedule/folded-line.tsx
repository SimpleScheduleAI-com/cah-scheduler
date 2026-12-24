import type { FoldedLine } from "@/lib/scenarios/variant-wording";

/** A card line whose reason opens under a question; the line itself may be said elsewhere. */
export function FoldedNote({ line }: { line: FoldedLine | null }) {
  if (!line) return null;
  return (
    <div className="text-xs text-muted-foreground">
      {line.short && <p>{line.short}</p>}
      <details>
        <summary className="cursor-pointer">{line.ask}</summary>
        <p>{line.why.charAt(0).toUpperCase() + line.why.slice(1)}.</p>
      </details>
    </div>
  );
}
