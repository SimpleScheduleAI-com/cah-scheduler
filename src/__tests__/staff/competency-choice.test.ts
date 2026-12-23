/**
 * Adding a staff member by hand (founder, 2026-12-23): the competency level has
 * no default. The form cannot be saved and the API refuses until it is chosen.
 */
import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { request, swapWorld, useSwapDatabase } from "../helpers/swap-world";
import {
  LEVEL_HELP,
  LEVEL_MISSING,
  competencyLevelOf,
} from "@/lib/staffing/competency-level";
import { CompetencyField } from "@/components/staff/competency-field";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

const NEW = {
  firstName: "Ana",
  lastName: "Reyes",
  role: "CNA",
  employmentType: "full_time",
  hireDate: "2024-01-15",
  homeUnit: "Med-Surg",
};

async function add(body: Record<string, unknown>) {
  const w = await swapWorld();
  const route = await import("@/app/api/staff/route");
  const res = await route.POST(request("POST", "/api/staff", body));
  return {
    status: res.status,
    body: await res.json(),
    stored: w.db.select().from(w.schema.staff).all(),
  };
}

describe("POST /api/staff and the competency level", () => {
  it.each([undefined, null, "", 0, 6, 2.5, "abc"])(
    "refuses %o and stores nobody",
    async (icuCompetencyLevel) => {
      const r = await add({ ...NEW, icuCompetencyLevel });
      expect(r.status).toBe(400);
      expect(r.body).toEqual({ error: LEVEL_MISSING });
      expect(r.stored).toEqual([]);
    },
  );

  it.each([1, 5])("stores the level that was chosen (%i)", async (level) => {
    const r = await add({ ...NEW, icuCompetencyLevel: level });
    expect(r.status).toBe(201);
    expect(r.stored[0].icuCompetencyLevel).toBe(level);
  });
});

describe("the field in the form", () => {
  const html = (value: number | null) =>
    renderToStaticMarkup(
      createElement(CompetencyField, { value, onChange: () => {} }),
    );

  it("starts with nothing chosen and says what the levels mean", () => {
    expect(html(null)).toContain("Choose a level");
    for (const v of [null, 3])
      expect(html(v)).toContain(LEVEL_HELP.replace(/'/g, "&#x27;"));
  });

  it("reads only a whole level from 1 to 5", () => {
    expect(
      [1, 5, null, undefined, 0, 6, 1.5, "3"].map(competencyLevelOf),
    ).toEqual([1, 5, null, null, null, null, null, null]);
  });
});
