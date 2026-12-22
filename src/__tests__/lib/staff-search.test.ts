import { describe, expect, it } from "vitest";
import { initialActiveIndex, searchStaff } from "@/lib/staff/search";

const people = [
  "Angela Torres",
  "Brianna Cole",
  "Gabriel Ortiz",
  "Brian Sanders",
  "José Núñez",
  "Sandra Bell",
  "Brian O'Neil",
  "Mary-Ann Lee",
].map((name, i) => ({ id: String(i), name }));

const find = (query: string) => searchStaff(people, query).map((p) => p.name);

describe("searchStaff", () => {
  it("returns everyone in the incoming order when nothing is typed", () => {
    expect(find("")).toEqual(people.map((p) => p.name));
    expect(find("   ")).toEqual(people.map((p) => p.name));
  });

  it("finds every name with a word that starts with the text, before mid-word matches", () => {
    // Gabriel comes before Brian Sanders in the list, but matches mid-word.
    expect(find("bri")).toEqual([
      "Brianna Cole",
      "Brian Sanders",
      "Brian O'Neil",
      "Gabriel Ortiz",
    ]);
  });

  it("matches the words in any order, with a comma, any case and extra spaces", () => {
    for (const q of [
      "san b",
      "b san",
      "sanders, brian",
      "Sanders,Brian",
      "  BRIAN   sanders ",
    ]) {
      expect(find(q)[0], q).toBe("Brian Sanders");
    }
    expect(find("sanders, brian")).toEqual(["Brian Sanders"]);
  });

  it("needs every typed word to match", () => {
    expect(find("brian torres")).toEqual([]);
  });

  it("ignores accents in the name and in the typed text", () => {
    expect(find("jose nunez")).toEqual(["José Núñez"]);
    expect(find("josé")).toEqual(["José Núñez"]);
    expect(find("Ángela")).toEqual(["Angela Torres"]);
  });

  it("handles apostrophes and hyphens however they are typed", () => {
    for (const q of ["o'neil", "o’neil", "oneil", "neil"]) {
      expect(find(q), q).toEqual(["Brian O'Neil"]);
    }
    expect(find("mary-ann")).toEqual(["Mary-Ann Lee"]);
    expect(find("mary ann")).toEqual(["Mary-Ann Lee"]);
  });

  it("keeps two people with the same first name, in the incoming order", () => {
    expect(find("brian ")).toEqual([
      "Brianna Cole",
      "Brian Sanders",
      "Brian O'Neil",
    ]);
  });

  it("returns nobody when nothing matches", () => {
    expect(find("zzz")).toEqual([]);
  });

  it("does not change the list it is given", () => {
    const before = people.slice();
    find("bri");
    expect(people).toEqual(before);
  });
});

describe("initialActiveIndex", () => {
  it("highlights the first match once something is typed", () => {
    expect(initialActiveIndex(3, "bri", -1)).toBe(0);
    expect(initialActiveIndex(0, "zzz", -1)).toBe(-1);
  });

  it("highlights the current choice, or nobody, before anything is typed", () => {
    expect(initialActiveIndex(44, "", 7)).toBe(7);
    expect(initialActiveIndex(44, "", -1)).toBe(-1);
  });

  it("highlights the only person there is", () => {
    expect(initialActiveIndex(1, "", -1)).toBe(0);
  });
});
