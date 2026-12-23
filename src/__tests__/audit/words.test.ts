/** Plain words for what the change log stores as codes (1.33.2). */
import { describe, expect, it } from "vitest";
import { exceptionLog } from "@/db/schema";
import { entityWords, performerWords } from "@/lib/audit/words";

describe("entityWords", () => {
  it("has plain words for every entity type the log can hold", () => {
    for (const type of exceptionLog.entityType.enumValues)
      expect(entityWords(type), type).toMatch(/^[A-Z][A-Za-z ]+$/);
    expect(entityWords("open_shift")).toBe("Open shift");
    expect(entityWords("swap_request")).toBe("Swap request");
    expect(entityWords("prn_availability")).toBe("PRN availability");
  });
  it("a code it does not know still reads without underscores", () => {
    expect(entityWords("some_new_thing")).toBe("Some new thing");
  });
});

describe("performerWords", () => {
  it("roles in words, people by the name stored", () => {
    expect(performerWords("nurse_manager")).toBe("the nurse manager");
    expect(performerWords("charge_nurse")).toBe("the charge nurse");
    expect(performerWords("system")).toBe("the app");
    expect(performerWords("Angela Torres")).toBe("Angela Torres");
    expect(performerWords("angela_t@example.org")).toBe("angela_t@example.org");
  });
});
