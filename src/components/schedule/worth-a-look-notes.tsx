import type { WorthALook } from "@/lib/schedules/worth-a-look";

/**
 * One quiet line per note, above the grid, so that it is seen before Publish without
 * scrolling. Information only: no color, no count, no dialog. Nothing when there is
 * nothing to say.
 */
export function WorthALookNotes({
  notes,
  published,
}: {
  notes: readonly WorthALook[];
  published: boolean;
}) {
  if (notes.length === 0) return null;
  return (
    <div className="mb-3 space-y-1 text-sm text-muted-foreground print:hidden">
      {notes.map((note) => (
        <p key={note.id}>
          {published ? "Worth a look: " : "Worth a look before you publish: "}
          {note.text}{" "}
          <a href={`#${note.id}`} className="underline">
            Read more
          </a>
        </p>
      ))}
    </div>
  );
}
