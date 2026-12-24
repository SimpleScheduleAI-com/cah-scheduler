"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The "?" at the foot of the sidebar: the checklist, quick navigation and
 * shortcuts. It closes on "?", on Escape, on a press outside it and when the
 * page changes (1.38.1).
 */
export function HelpMenu({
  pathname,
  modKey,
  onGettingStarted,
}: {
  pathname: string;
  modKey: string;
  onGettingStarted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(pathname);
  if (page !== pathname) {
    setPage(pathname);
    setOpen(false);
  }
  const box = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onPress = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPress);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPress);
    };
  }, [open]);

  const item =
    "flex w-full items-center justify-between rounded px-2.5 py-2 text-left hover:bg-accent hover:text-accent-foreground";
  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        aria-label="Help"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-7 w-7 items-center justify-center rounded-full border border-muted-foreground/30 text-sm font-semibold text-muted-foreground hover:border-primary hover:text-primary transition-colors"
      >
        ?
      </button>
      {open && (
        <div className="absolute bottom-9 right-0 z-50 w-48 rounded-md border bg-popover p-1 text-sm shadow-md">
          <button
            type="button"
            className={item}
            onClick={() => {
              close();
              onGettingStarted();
            }}
          >
            Getting-started steps
          </button>
          <button
            type="button"
            className={item}
            onClick={() => {
              close();
              window.dispatchEvent(new Event("open-command-palette"));
            }}
          >
            Quick navigation
            <kbd className="rounded border bg-muted px-1.5 py-0.5 text-[10px]">
              {modKey === "⌘" ? "⌘K" : "Ctrl+K"}
            </kbd>
          </button>
          <button
            type="button"
            className={item}
            onClick={() => {
              close();
              window.dispatchEvent(new Event("open-keyboard-shortcuts"));
            }}
          >
            Keyboard shortcuts
            <kbd className="rounded border bg-muted px-1.5 py-0.5 text-[10px]">
              ?
            </kbd>
          </button>
        </div>
      )}
    </div>
  );
}
