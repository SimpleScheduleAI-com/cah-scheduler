import { describe, it, expect } from "vitest";
import {
  SHORT_STAFFED_SAMPLE_URL,
  firstDownload,
} from "@/lib/import/sample-links";

describe("firstDownload", () => {
  it("no staff yet: it is a sample roster and says so", () => {
    expect(firstDownload(0).button).toBe("Download sample roster (.xlsx)");
    expect(firstDownload(0).description).toContain("46 staff");
  });

  it("with staff: it is the hospital's own data, never called a sample", () => {
    expect(firstDownload(46).button).toBe("Download current data (.xlsx)");
    expect(JSON.stringify(firstDownload(46))).not.toMatch(/sample/i);
  });

  it("not known yet: claims neither", () => {
    expect(JSON.stringify(firstDownload(null))).not.toMatch(/sample|current/i);
  });

  it("the short-staffed sample keeps its address", () => {
    expect(SHORT_STAFFED_SAMPLE_URL).toBe("/api/import?sample=short-staffed");
  });
});
