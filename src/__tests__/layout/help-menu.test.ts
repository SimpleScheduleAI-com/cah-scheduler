/** The help menu closes on Escape, on a press outside and on a new page (1.38.1). */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { HelpMenu } from "@/components/layout/help-menu";
import { act, mount } from "../helpers/page-harness";

let on: Record<string, (e: object) => void>;
const props = { pathname: "/staff", modKey: "⌘", onGettingStarted: () => {} };

beforeEach(() => {
  on = {};
  vi.stubGlobal("window", { dispatchEvent: () => true });
  vi.stubGlobal("document", {
    addEventListener: (name: string, f: (e: object) => void) => (on[name] = f),
    removeEventListener: () => {},
  });
});
afterEach(() => vi.unstubAllGlobals());

async function opened() {
  const menu = mount(HelpMenu, props);
  const isOpen = () => menu.text().includes("Keyboard shortcuts");
  act(menu.get("button", "?"), "onClick");
  await menu.settle();
  expect(isOpen()).toBe(true);
  return { menu, isOpen };
}

it("closes on Escape only, of the keys", async () => {
  const { menu, isOpen } = await opened();
  on.keydown({ key: "a" });
  await menu.settle();
  expect(isOpen()).toBe(true);
  on.keydown({ key: "Escape" });
  await menu.settle();
  expect(isOpen()).toBe(false);
});

it("closes on a press outside, not inside", async () => {
  const { menu, isOpen } = await opened();
  const box = menu.all()[0] as unknown as {
    props: { ref: { current: unknown } };
  };
  box.props.ref.current = { contains: (x: unknown) => x === "inside" };
  on.pointerdown({ target: "inside" });
  await menu.settle();
  expect(isOpen()).toBe(true);
  on.pointerdown({ target: "outside" });
  await menu.settle();
  expect(isOpen()).toBe(false);
});

it("closes on ? and when the page changes, and stays closed on the way back", async () => {
  let to: (pathname: string) => void = () => {};
  const menu = mount(() => {
    const [pathname, setPathname] = useState("/staff");
    to = setPathname;
    return HelpMenu({ ...props, pathname });
  });
  const isOpen = () => menu.text().includes("Keyboard shortcuts");
  const press = async () => {
    act(menu.get("button", "?"), "onClick");
    await menu.settle();
  };
  await press();
  await press();
  expect(isOpen()).toBe(false);
  await press();
  expect(isOpen()).toBe(true);
  to("/audit");
  await menu.settle();
  expect(isOpen()).toBe(false);
  to("/staff");
  await menu.settle();
  expect(isOpen()).toBe(false);
});
