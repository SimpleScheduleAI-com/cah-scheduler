"use client";

import { useEffect, useRef } from "react";

/** How often a page that is on screen reads its list again. */
export const AUTO_REFRESH_MS = 60_000;

interface AutoRefresh<T> {
  /** Reads the data. Must throw when it cannot: the page then keeps its list. */
  load: () => Promise<T>;
  /** Puts it on the page. Must not touch the page's "loading" state. */
  apply: (data: T) => void;
}

/** The part of `document` the rules read (a fake one in the tests). */
type Page = Pick<
  Document,
  | "visibilityState"
  | "querySelector"
  | "addEventListener"
  | "removeEventListener"
>;

/**
 * Reads a page's data again when its tab comes back into view and every minute
 * while it is in view. Three rules keep it out of the way:
 *  - never while the tab is hidden;
 *  - never while a dialog, a sheet or a drop-down list is open on the page, or
 *    while the page is busy (a save or its own load under way);
 *  - what was read before a save must not be put on the page after it, so an
 *    answer is dropped when the page was busy at any time since the question,
 *    and also when a dialog is open by then.
 */
export function startAutoRefresh<T>(
  source: () => AutoRefresh<T>,
  page: Page = document,
  win: Pick<Window, "addEventListener" | "removeEventListener"> = window,
): { setBusy: (busy: boolean) => void; stop: () => void } {
  let busy = false;
  let reading = false;
  // Goes up each time the page becomes busy (and when it is left).
  let interruptions = 0;

  const paused = () =>
    busy ||
    page.visibilityState !== "visible" ||
    page.querySelector(
      '[role="dialog"], [role="alertdialog"], [role="listbox"]',
    ) !== null;

  async function refresh() {
    if (reading || paused()) return;
    reading = true;
    const before = interruptions;
    try {
      const data = await source().load();
      if (interruptions === before && !paused()) source().apply(data);
    } catch {
      // Nobody asked for this read: keep what is on the page.
    } finally {
      reading = false;
    }
  }

  const onReturn = () => void refresh();
  page.addEventListener("visibilitychange", onReturn);
  win.addEventListener("focus", onReturn);
  const timer = setInterval(onReturn, AUTO_REFRESH_MS);

  return {
    setBusy(next) {
      if (next && !busy) interruptions++;
      busy = next;
    },
    stop() {
      interruptions++;
      clearInterval(timer);
      page.removeEventListener("visibilitychange", onReturn);
      win.removeEventListener("focus", onReturn);
    },
  };
}

/**
 * `startAutoRefresh` for a page component. `busy`: true while the page saves or
 * loads by itself. Open dialogs are seen without being told.
 */
export function useAutoRefresh<T>({
  load,
  apply,
  busy,
}: AutoRefresh<T> & { busy: boolean }): void {
  const latest = useRef<AutoRefresh<T>>({ load, apply });
  const running = useRef<ReturnType<typeof startAutoRefresh> | null>(null);

  useEffect(() => {
    latest.current = { load, apply };
  });
  useEffect(() => {
    const started = startAutoRefresh(() => latest.current);
    running.current = started;
    return started.stop;
  }, []);
  useEffect(() => {
    running.current?.setBusy(busy);
  }, [busy]);
}
