import { describe, expect, it } from "vitest";
import {
  calloutOrderWords,
  lowCensusOrderWords,
  patientsText,
} from "@/lib/units/words";

describe("the Units page in words", () => {
  it("says the callout and low census orders without codes", () => {
    expect(calloutOrderWords(["float", "per_diem", "overtime", "agency"])).toBe(
      "Float pool, then PRN staff, then own staff on overtime, then agency",
    );
    expect(
      lowCensusOrderWords(["voluntary", "overtime", "per_diem", "full_time"]),
    ).toBe(
      "Volunteers, then staff on overtime, then PRN staff, then full-time staff",
    );
    expect(calloutOrderWords(["on_call"])).toBe("On call");
  });
  it("gives one number when a band holds one patient count", () => {
    expect(patientsText(1, 1)).toBe("1 patient");
    expect(patientsText(4, 4)).toBe("4 patients");
    expect(patientsText(2, 3)).toBe("2 – 3 patients");
  });
});
