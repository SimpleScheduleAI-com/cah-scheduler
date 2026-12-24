import { db } from "@/db";
import { rule } from "@/db/schema";
import { NextResponse } from "next/server";
import { logAuditEvent } from "@/lib/audit/logger";
import { loggedRule } from "@/lib/rules/logged-rule";

export async function GET() {
  const allRules = db
    .select()
    .from(rule)
    .orderBy(rule.ruleType, rule.name)
    .all();
  return NextResponse.json(allRules);
}

export async function POST(request: Request) {
  const body = await request.json();

  const newRule = db
    .insert(rule)
    .values({
      name: body.name,
      ruleType: body.ruleType,
      category: body.category,
      description: body.description || null,
      parameters: body.parameters ?? {},
      weight: body.weight ?? 1.0,
      isActive: body.isActive ?? true,
    })
    .returning()
    .get();

  // The options' figures are from before it (scenarios/changed-since.ts).
  logAuditEvent({
    entityType: "rule",
    entityId: newRule.id,
    action: "created",
    description: `Rule added: ${newRule.name}`,
    newState: loggedRule(newRule),
  });

  return NextResponse.json(newRule, { status: 201 });
}
