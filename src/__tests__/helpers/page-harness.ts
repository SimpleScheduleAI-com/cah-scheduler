/**
 * Runs a page component without a browser, so that a test can press its buttons
 * and see what it then shows: the page's own state, effects and handlers are
 * real, the components it uses are looked at but not run (`open` runs one).
 * There is no DOM library in this project. It stands in for React's hooks
 * during the call, through the door React keeps for its own renderers; an
 * upgrade of React may close it, and then these tests fail at once, not quietly.
 */
import * as React from "react";
import type { ReactElement, ReactNode } from "react";

type Props = Record<string, unknown> & { children?: ReactNode };
export type Element = ReactElement<Props>;
type Component = (props: never) => ReactNode;

const internals = (
  React as unknown as Record<string, { H: unknown } | undefined>
).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

const same = (a?: readonly unknown[], b?: readonly unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

/** `strict`: every effect of the first render runs, is cleaned up and runs again, as React does in development. */
export function mount(
  component: Component,
  props: object = {},
  { strict = false } = {},
) {
  if (!internals)
    throw new Error("React has no hook dispatcher to stand in for");
  const cells: { value?: unknown; deps?: readonly unknown[] }[] = [];
  let at = 0;
  let tree: ReactNode = null;
  let dirty = true;
  let first = true;
  let effects: (() => unknown)[] = [];

  const cell = (first: () => unknown) => {
    const i = at++;
    return (cells[i] ??= { value: first() });
  };
  const useMemo = (make: () => unknown, deps?: readonly unknown[]) => {
    const c = cell(() => undefined);
    if (!same(c.deps, deps)) Object.assign(c, { value: make(), deps });
    return c.value;
  };
  const useState = (first: unknown) => {
    const c = cell(() => (typeof first === "function" ? first() : first));
    const set = (next: unknown) => {
      const value = typeof next === "function" ? next(c.value) : next;
      if (!Object.is(value, c.value)) dirty = true;
      c.value = value;
    };
    return [c.value, set];
  };
  const useEffect = (run: () => unknown, deps?: readonly unknown[]) => {
    const c = cell(() => undefined);
    if (same(c.deps, deps)) return;
    c.deps = deps;
    effects.push(run);
  };
  const hooks = {
    useState,
    useMemo,
    useEffect,
    useLayoutEffect: useEffect,
    useCallback: (fn: unknown, deps?: readonly unknown[]) =>
      useMemo(() => fn, deps),
    useRef: (current: unknown) => cell(() => ({ current })).value,
    useId: () => `id-${at++}`,
    useContext: (c: { _currentValue: unknown }) => c._currentValue,
    useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
  };

  const render = () => {
    for (let n = 0; dirty; n++) {
      if (n > 50) throw new Error("the page never comes to rest");
      dirty = false;
      at = 0;
      effects = [];
      const before = internals.H;
      internals.H = hooks;
      try {
        tree = (component as (p: object) => ReactNode)(props);
      } finally {
        internals.H = before;
      }
      const cleanups = effects.map((run) => run());
      if (strict && first) {
        for (const undo of cleanups) if (typeof undo === "function") undo();
        for (const run of effects) run();
      }
      first = false;
    }
  };
  render();

  return {
    /** Lets every answer arrive and every change show. */
    async settle() {
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 0));
        render();
      }
    },
    /** Every element on the page now. */
    all: () => elementsIn(tree),
    /** The one element of this component (or tag) that holds this text, or passes the check. */
    get(type: unknown, which: string | ((e: Element) => boolean) = () => true) {
      const found = elementsIn(tree).filter(
        (e) =>
          e.type === type &&
          (typeof which === "string" ? textOf(e) === which : which(e)),
      );
      if (found.length !== 1)
        throw new Error(`${found.length} elements match, 1 expected`);
      return found[0];
    },
    has: (type: unknown) => elementsIn(tree).some((e) => e.type === type),
    text: () => textOf(tree),
  };
}

/** Every element in a piece of a page, outermost first. */
export function elementsIn(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elementsIn);
  if (!React.isValidElement(node)) return [];
  const e = node as Element;
  return [e, ...elementsIn(e.props.children)];
}

export function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return `${node}`;
  if (Array.isArray(node)) return node.map(textOf).join("");
  return React.isValidElement(node)
    ? textOf((node as Element).props.children)
    : "";
}

/** Runs a component found on a page, with the props the page gave it. */
export const open = (e: Element, options?: { strict?: boolean }) =>
  mount(e.type as Component, e.props, options);

/** Presses a button, or chooses a value. */
export const act = (e: Element, handler: string, ...args: unknown[]) =>
  (e.props[handler] as (...a: unknown[]) => unknown)(...args);
