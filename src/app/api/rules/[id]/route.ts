import { db } from "@/db";
import { rule, exceptionLog } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { logAuditEvent } from "@/lib/audit/logger";
import { loggedRule } from "@/lib/rules/logged-rule";
import { ALWAYS_ACTIVE_RULES } from "@/lib/engine/rules/always-active";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const r = db.select().from(rule).where(eq(rule.id, id)).get();

  if (!r) {
    return NextResponse.json({ error: "Rule not found" }, { status: 404 });
  }

  return NextResponse.json(r);
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json();

  const existing = db.select().from(rule).where(eq(rule.id, id)).get();

  const evaluatorId = (existing?.parameters as { evaluator?: string } | null)
    ?.evaluator;
  if (
    body.isActive === false &&
    evaluatorId !== undefined &&
    ALWAYS_ACTIVE_RULES.has(evaluatorId)
  ) {
    return NextResponse.json(
      { error: "This rule is always active and cannot be turned off." },
      { status: 400 },
    );
  }

  // The settings of an always-active rule may change, but not which evaluator
  // it runs: rewriting `parameters` without its evaluator key would switch the
  // rule off by another door.
  if (
    evaluatorId !== undefined &&
    ALWAYS_ACTIVE_RULES.has(evaluatorId) &&
    body.parameters !== undefined &&
    (body.parameters as { evaluator?: unknown } | null)?.evaluator !==
      evaluatorId
  ) {
    return NextResponse.json(
      { error: "This rule's settings cannot be changed." },
      { status: 400 },
    );
  }

  const updated = db
    .update(rule)
    .set({
      name: body.name,
      ruleType: body.ruleType,
      category: body.category,
      description: body.description,
      parameters: body.parameters,
      weight: body.weight,
      isActive: body.isActive,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(rule.id, id))
    .returning()
    .get();

  if (!updated) {
    return NextResponse.json({ error: "Rule not found" }, { status: 404 });
  }

  db.insert(exceptionLog)
    .values({
      entityType: "rule",
      entityId: id,
      action: "updated",
      description: `Rule configuration updated: ${updated.name}`,
      previousState: existing && loggedRule(existing),
      newState: loggedRule(updated),
      performedBy: "nurse_manager",
    })
    .run();

  return NextResponse.json(updated);
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const existing = db.select().from(rule).where(eq(rule.id, id)).get();
  const evaluatorId = (existing?.parameters as { evaluator?: string } | null)
    ?.evaluator;
  if (evaluatorId !== undefined && ALWAYS_ACTIVE_RULES.has(evaluatorId)) {
    return NextResponse.json(
      { error: "This rule is always active and cannot be removed." },
      { status: 400 },
    );
  }
  db.delete(rule).where(eq(rule.id, id)).run();
  if (existing)
    logAuditEvent({
      entityType: "rule",
      entityId: id,
      action: "deleted",
      description: `Rule removed: ${existing.name}`,
      previousState: loggedRule(existing),
    });
  return NextResponse.json({ success: true });
}
