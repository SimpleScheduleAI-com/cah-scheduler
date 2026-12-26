/**
 * Guard: no code writes who holds a shift without working out the mark "outside the
 * home unit" for that nurse (1.41.5). It reads the source of `src/`: the object given
 * to an insert into the assignment table must END with `...homeMark(...)` or
 * `...floatMark(...)`; so must an update, unless it is written out in full and names
 * neither the nurse, the shift nor the mark (a change of status, charge or overtime).
 *
 * It cannot see: raw SQL built from pieces, a table handed to a helper under another
 * name, or the right function asked about the wrong nurse or shift. For the last,
 * outside-home-unit-mark.test.ts tries each path.
 */
import fs from "fs";
import path from "path";
import ts from "typescript";
import { expect, it } from "vitest";

const OWN = ["staffId", "shiftId", "isFloat", "floatFromUnit"];

/** The writes in `source` that forget the mark, as "line: why"; and how many writes it has. */
function check(source: string) {
  const file = ts.createSourceFile(
    "x.ts",
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const names = new Set(["assignment"]);
  const forgotten: string[] = [];
  let writes = 0;
  const isTable = (e?: ts.Expression) =>
    !!e &&
    (ts.isIdentifier(e)
      ? names.has(e.text)
      : ts.isPropertyAccessExpression(e) && e.name.text === "assignment");
  const problem = (arg: ts.Expression | undefined, insert: boolean) => {
    if (!arg || !ts.isObjectLiteralExpression(arg))
      return "the row is not written out here";
    const last = arg.properties.at(-1);
    if (
      last &&
      ts.isSpreadAssignment(last) &&
      ts.isCallExpression(last.expression) &&
      /^(homeMark|floatMark)$/.test(last.expression.expression.getText())
    )
      return null;
    if (insert) return "does not end with the mark";
    const named = arg.properties.map((p) =>
      ts.isSpreadAssignment(p) ? "..." : (p.name?.getText() ?? "?"),
    );
    return named.some(
      (n) => n === "..." || n.startsWith("[") || OWN.includes(n),
    )
      ? "changes the holder or the mark, and does not end with the mark"
      : null;
  };
  const visit = (n: ts.Node): void => {
    if (ts.isImportSpecifier(n) && n.propertyName?.text === "assignment")
      names.add(n.name.text);
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      /^(insert|update)$/.test(n.expression.name.text) &&
      isTable(n.arguments[0])
    ) {
      writes++;
      const insert = n.expression.name.text === "insert";
      const next = n.parent;
      const call = next.parent;
      const chained =
        ts.isPropertyAccessExpression(next) &&
        ts.isCallExpression(call) &&
        next.name.text === (insert ? "values" : "set");
      const why = chained
        ? problem(call.arguments[0], insert)
        : "the row is not written out here";
      if (why)
        forgotten.push(
          `${file.getLineAndCharacterOfPosition(n.getStart()).line + 1}: ${why}`,
        );
    }
    if (
      (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) &&
      /\b(insert\s+(or\s+\w+\s+)?into|replace\s+into|update)\s+["'`\\]*assignment\b["'`\\]*\s*(\(|set\b|values\b|select\b)/i.test(
        n.getText(),
      )
    )
      forgotten.push(
        `${file.getLineAndCharacterOfPosition(n.getStart()).line + 1}: raw SQL`,
      );
    ts.forEachChild(n, visit);
  };
  visit(file);
  return { writes, forgotten };
}

it("every write of the assignment table in src/", () => {
  const root = path.join(process.cwd(), "src");
  const files = fs
    .readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !f.startsWith("__tests__"));
  let writes = 0;
  const forgotten = files.flatMap((f) => {
    const seen = check(fs.readFileSync(path.join(root, f), "utf8"));
    writes += seen.writes;
    return seen.forgotten.map((why) => `src/${f}:${why}`);
  });
  expect(forgotten).toEqual([]);
  // It does find them: were the table renamed, this would fall to none.
  expect(writes).toBeGreaterThan(10);
});

it("catches a write that forgets", () => {
  const bad = [
    `db.insert(assignment).values({ shiftId, staffId }).run()`,
    `db.insert(schema.assignment).values(rows).run()`,
    `db.insert(assignment).values({ ...homeMark(a, b), ...row }).run()`,
    `tx.update(assignment).set({ staffId }).run()`,
    `db.update(assignment).set({ ...values }).run()`,
    `db.update(assignment).set({ isFloat: false }).run()`,
    `import { assignment as a } from "@/db/schema"; db.insert(a).values({ staffId })`,
    `const q = db.insert(assignment); q.values({ staffId })`,
    "sqlite.exec(`INSERT INTO assignment (id) VALUES (1)`)",
  ];
  for (const source of bad)
    expect(check(source).forgotten, source).toHaveLength(1);
  const good = [
    `db.insert(assignment).values({ ...row, ...homeMark(a, b) }).run()`,
    `db.update(assignment).set({ staffId, ...homeMark(a, b) }).run()`,
    `db.update(assignment).set({ status: "cancelled", updatedAt }).run()`,
    `db.insert(openShift).values({ staffId }).run()`,
  ];
  for (const source of good)
    expect(check(source).forgotten, source).toEqual([]);
});
