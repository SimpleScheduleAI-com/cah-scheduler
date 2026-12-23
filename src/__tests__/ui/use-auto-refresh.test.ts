/**
 * When a page may read its list again by itself (lib/use-auto-refresh.ts), on a
 * stand-in for the browser's page and window.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTO_REFRESH_MS, startAutoRefresh } from "@/lib/use-auto-refresh";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function page() {
  const events = new EventTarget();
  const win = new EventTarget();
  const state = { visible: true, openRole: null as string | null };
  const doc = {
    get visibilityState() {
      return state.visible ? "visible" : "hidden";
    },
    querySelector: (selector: string) =>
      state.openRole && selector.includes(`"${state.openRole}"`) ? {} : null,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  } as unknown as Document;

  const shown: number[] = [];
  let reads = 0;
  let answer: (() => Promise<number>) | null = null;
  const refresh = startAutoRefresh(
    () => ({
      load: () => {
        reads++;
        return answer ? answer() : Promise.resolve(reads);
      },
      apply: (n: number) => void shown.push(n),
    }),
    doc,
    win as unknown as Window,
  );
  return {
    state,
    refresh,
    shown,
    reads: () => reads,
    answerWith: (a: () => Promise<number>) => void (answer = a),
    minute: () => vi.advanceTimersByTimeAsync(AUTO_REFRESH_MS),
    focus: async () => {
      win.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(0);
    },
    comeBack: async () => {
      state.visible = true;
      events.dispatchEvent(new Event("visibilitychange"));
      win.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

describe("a page's list refreshing by itself", () => {
  it("reads every minute while in view, and not before", async () => {
    const p = page();
    await vi.advanceTimersByTimeAsync(AUTO_REFRESH_MS - 1);
    expect(p.reads()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await p.minute();
    expect(p.shown).toEqual([1, 2]);
  });

  it("reads on focus, and once when the tab comes back into view", async () => {
    const p = page();
    await p.focus();
    expect(p.shown).toEqual([1]);
    p.state.visible = false;
    await p.comeBack();
    expect(p.shown).toEqual([1, 2]);
  });

  it("never reads while the tab is hidden", async () => {
    const p = page();
    p.state.visible = false;
    await p.minute();
    await p.focus();
    expect(p.reads()).toBe(0);
  });

  it.each(["dialog", "alertdialog", "listbox"])(
    "never reads while a %s is open, and starts again when it closes",
    async (role) => {
      const p = page();
      p.state.openRole = role;
      await p.minute();
      await p.focus();
      expect(p.reads()).toBe(0);
      p.state.openRole = null;
      await p.minute();
      expect(p.shown).toEqual([1]);
    },
  );

  it("never reads while the page is saving", async () => {
    const p = page();
    p.refresh.setBusy(true);
    await p.minute();
    await p.focus();
    expect(p.reads()).toBe(0);
    p.refresh.setBusy(false);
    await p.focus();
    expect(p.shown).toEqual([1]);
  });

  /** A read whose answer the test gives when it likes. */
  function slowRead(p: ReturnType<typeof page>) {
    let arrive!: (n: number) => void;
    p.answerWith(() => new Promise((resolve) => (arrive = resolve)));
    return async (n: number) => {
      arrive(n);
      await vi.advanceTimersByTimeAsync(0);
    };
  }

  it("drops an answer asked for before a save, even when the save is over", async () => {
    const p = page();
    const arrive = slowRead(p);
    await p.focus();
    p.refresh.setBusy(true);
    p.refresh.setBusy(false);
    await arrive(7);
    expect(p.shown).toEqual([]);
    await p.focus();
    await arrive(8);
    expect(p.shown).toEqual([8]);
  });

  it("drops an answer that arrives while a dialog is open or after leaving", async () => {
    const p = page();
    const arrive = slowRead(p);
    await p.focus();
    p.state.openRole = "dialog";
    await arrive(7);
    expect(p.shown).toEqual([]);

    p.state.openRole = null;
    await p.focus();
    p.refresh.stop();
    await arrive(8);
    expect(p.shown).toEqual([]);
  });

  it("does not start a second read while one is under way", async () => {
    const p = page();
    slowRead(p);
    await p.focus();
    await p.focus();
    await p.minute();
    expect(p.reads()).toBe(1);
  });

  it("keeps the list when a read fails, and tries again later", async () => {
    const p = page();
    p.answerWith(() => Promise.reject(new Error("offline")));
    await p.focus();
    expect(p.shown).toEqual([]);
    p.answerWith(() => Promise.resolve(5));
    await p.minute();
    expect(p.shown).toEqual([5]);
  });

  it("stops when the page is left", async () => {
    const p = page();
    p.refresh.stop();
    await p.minute();
    await p.focus();
    expect(p.reads()).toBe(0);
  });
});
