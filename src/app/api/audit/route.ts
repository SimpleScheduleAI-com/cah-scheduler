import { db } from "@/db";
import { exceptionLog } from "@/db/schema";
import { eq, and, gte, lte } from "drizzle-orm";
import type { InferSelectModel } from "drizzle-orm";
import { NextResponse } from "next/server";
import { inPlainWords } from "@/lib/audit/entry-names";
import { parseDbTime } from "@/lib/date/db-time";

type EntityType = InferSelectModel<typeof exceptionLog>["entityType"];
type ActionType = InferSelectModel<typeof exceptionLog>["action"];

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const entityType = searchParams.get("entityType");
  const entityId = searchParams.get("entityId");
  const action = searchParams.get("action");
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const limit = parseInt(searchParams.get("limit") ?? "100");

  const query = db.select().from(exceptionLog);

  const conditions = [];
  if (entityType) {
    conditions.push(eq(exceptionLog.entityType, entityType as EntityType));
  }
  if (entityId) {
    conditions.push(eq(exceptionLog.entityId, entityId));
  }
  if (action) {
    conditions.push(eq(exceptionLog.action, action as ActionType));
  }
  if (from) {
    conditions.push(gte(exceptionLog.createdAt, from));
  }
  if (to) {
    // Include all records up to end of the "to" day
    conditions.push(lte(exceptionLog.createdAt, `${to}T23:59:59`));
  }

  const rows =
    conditions.length > 0 ? query.where(and(...conditions)).all() : query.all();

  // Newest first by the instant, not by the text: the column holds both
  // SQLite's "YYYY-MM-DD HH:MM:SS" and ISO strings with a "T", and as text an
  // ISO value sorts after a space-separated one of the same day.
  const instant = (createdAt: string) =>
    parseDbTime(createdAt)?.getTime() ?? Number.NEGATIVE_INFINITY;
  const logs = rows
    .sort(
      (a, b) =>
        instant(b.createdAt) - instant(a.createdAt) ||
        b.createdAt.localeCompare(a.createdAt),
    )
    .slice(0, Number.isNaN(limit) ? 100 : limit);

  return NextResponse.json(inPlainWords(logs));
}
