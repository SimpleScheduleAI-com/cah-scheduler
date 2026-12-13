/**
 * The colour of a nurse's circle shows her role, nothing else (1.23.3).
 * Before, the colour came from a hash of the name and meant nothing.
 */

import { describe, it, expect } from "vitest";
import { avatarColorClass } from "@/components/ui/avatar";

describe("avatarColorClass", () => {
  it("RN is blue", () => {
    expect(avatarColorClass("RN")).toBe("bg-blue-600");
  });

  it("LVN is teal", () => {
    expect(avatarColorClass("LVN")).toBe("bg-teal-700");
  });

  it("LPN reads as LVN (the data uses both spellings)", () => {
    expect(avatarColorClass("LPN")).toBe(avatarColorClass("LVN"));
  });

  it("CNA is purple", () => {
    expect(avatarColorClass("CNA")).toBe("bg-purple-600");
  });

  it("any other role, or none, is the one neutral colour", () => {
    expect(avatarColorClass("Tech")).toBe("bg-stone-500");
    expect(avatarColorClass("")).toBe("bg-stone-500");
    expect(avatarColorClass(null)).toBe("bg-stone-500");
    expect(avatarColorClass(undefined)).toBe("bg-stone-500");
    expect(avatarColorClass()).toBe("bg-stone-500");
  });

  it("role matching ignores case and surrounding spaces", () => {
    expect(avatarColorClass("rn")).toBe("bg-blue-600");
    expect(avatarColorClass("lvn")).toBe("bg-teal-700");
    expect(avatarColorClass("lpn")).toBe("bg-teal-700");
    expect(avatarColorClass(" cna ")).toBe("bg-purple-600");
  });

  it("agency wins over every role", () => {
    for (const role of ["RN", "LVN", "LPN", "CNA", "Tech", null, undefined]) {
      expect(avatarColorClass(role, true)).toBe("bg-slate-700");
    }
  });

  it("not agency leaves the role colour alone", () => {
    expect(avatarColorClass("RN", false)).toBe("bg-blue-600");
  });
});
