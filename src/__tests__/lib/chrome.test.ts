/**
 * Which routes get the manager chrome (sidebar, menu button, first-schedule
 * pop-up). /login and the nurse portal /my* do not. And who gets the sidebar's
 * Log out button.
 */
import { describe, it, expect } from "vitest";
import { hasManagerChrome, showsManagerLogout } from "@/lib/layout/chrome";

describe("hasManagerChrome", () => {
  it("is true for manager pages", () => {
    for (const p of [
      "/",
      "/dashboard",
      "/schedule/abc",
      "/scenarios",
      "/staff",
    ])
      expect(hasManagerChrome(p)).toBe(true);
  });
  it("is false on the login page and under it", () => {
    expect(hasManagerChrome("/login")).toBe(false);
    expect(hasManagerChrome("/login/reset")).toBe(false);
  });
  it("is false on the nurse portal and under it", () => {
    expect(hasManagerChrome("/my")).toBe(false);
    expect(hasManagerChrome("/my/swaps")).toBe(false);
  });
  it("does not mistake a similar name for those routes", () => {
    expect(hasManagerChrome("/myth")).toBe(true);
    expect(hasManagerChrome("/loginx")).toBe(true);
  });
  it("treats a missing path as manager chrome", () => {
    expect(hasManagerChrome(null)).toBe(true);
  });
});

describe("showsManagerLogout", () => {
  it("is true only for a signed-in manager", () => {
    expect(showsManagerLogout({ role: "manager" })).toBe(true);
    expect(showsManagerLogout({ role: "nurse" })).toBe(false);
    expect(showsManagerLogout(null)).toBe(false);
  });
});
