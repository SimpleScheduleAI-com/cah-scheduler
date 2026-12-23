"use client";

import { useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EntityHistoryDialog } from "@/components/ui/entity-history-dialog";

interface RowAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

/**
 * What can be done with a row: one button for what is usually done, and the rest
 * in the "⋯" menu, so the column is narrow and the row one or two lines high.
 */
export function RowActions({
  of,
  primary,
  more = [],
  history,
}: {
  /** Whose row it is, for a screen reader. */
  of: string;
  primary?: RowAction & {
    /** The words where the column is narrow. */
    short?: string;
    variant?: React.ComponentProps<typeof Button>["variant"];
  };
  more?: (RowAction & { destructive?: boolean })[];
  history: { entityId: string; entityType: string; title: string };
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  return (
    <div className="flex items-center justify-end gap-1">
      {primary && (
        <Button
          size="sm"
          variant={primary.variant ?? "default"}
          className="h-7 px-2.5 text-[13px]"
          disabled={primary.disabled}
          onClick={primary.onClick}
          aria-label={primary.short && primary.label}
        >
          {primary.short ? (
            <>
              <span className="md:max-lg:hidden">{primary.label}</span>
              <span className="hidden md:max-lg:inline">{primary.short}</span>
            </>
          ) : (
            primary.label
          )}
        </Button>
      )}
      {/* Not modal: most of these open a window of their own. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon"
            variant="ghost"
            className="size-7 shrink-0"
            title="More"
            aria-label={`More for ${of}`}
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {more.map((a) => (
            <DropdownMenuItem
              key={a.label}
              variant={a.destructive ? "destructive" : "default"}
              disabled={a.disabled}
              onSelect={a.onClick}
            >
              {a.label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onSelect={() => setHistoryOpen(true)}>
            History
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {historyOpen && (
        <EntityHistoryDialog
          {...history}
          onClose={() => setHistoryOpen(false)}
        />
      )}
    </div>
  );
}
