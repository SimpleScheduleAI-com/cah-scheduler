/** Switches every rule the app knows on, with its standard numbers. */
import type { fillWorld } from "./fill-world";

export async function everyRule(
  w: Pick<Awaited<ReturnType<typeof fillWorld>>, "db" | "schema">,
): Promise<void> {
  const { getAllEvaluators } = await import("@/lib/engine/rules");
  w.db
    .insert(w.schema.rule)
    .values(
      getAllEvaluators().map((e) => ({
        name: e.name,
        ruleType: e.type,
        category: "staffing" as const,
        description: e.name,
        parameters: { evaluator: e.id },
      })),
    )
    .run();
}
