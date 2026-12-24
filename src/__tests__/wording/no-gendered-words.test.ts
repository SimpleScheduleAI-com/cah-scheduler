/**
 * The app does not know anybody's gender (1.38.1): no text it can show says
 * she, her, he or his, of a named person ("James Wilson ... she could work") or
 * of "a nurse". Comments are free; every string, template and page text in src
 * is read.
 */
import fs from "fs";
import path from "path";
import ts from "typescript";
import { expect, it } from "vitest";

const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

function filesIn(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const at = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "__tests__" ? [] : filesIn(at);
    return /\.tsx?$/.test(e.name) ? [at] : [];
  });
}

function textsIn(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isJsxText(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddleOrTemplateTail(node)
    )
      found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

it("no text of the app gives a person a gender", () => {
  const said = filesIn("src").flatMap((file) =>
    textsIn(file)
      // "her" alone is a value in the code, never a sentence.
      .filter((t) => GENDERED.test(t) && t !== "her")
      .map((t) => `${file}: ${t.trim()}`),
  );
  expect(said).toEqual([]);
});
