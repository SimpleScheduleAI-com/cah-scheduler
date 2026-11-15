import { db } from "@/db";
import { censusBand } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

const NIGHT_FIELDS = [
  "requiredRNsNight",
  "requiredLPNsNight",
  "requiredCNAsNight",
] as const;
type NightField = (typeof NIGHT_FIELDS)[number];

/**
 * Night numbers from a request body. A missing key is left out (an update
 * keeps the stored value); null or "" means "same as day" and is stored as
 * null; anything else must be a whole number, zero or more.
 */
function readNightNumbers(
  body: Record<string, unknown>,
): { values: Partial<Record<NightField, number | null>> } | { error: string } {
  const values: Partial<Record<NightField, number | null>> = {};
  for (const field of NIGHT_FIELDS) {
    const raw = body[field];
    if (raw === undefined) continue;
    if (raw === null || (typeof raw === "string" && raw.trim() === "")) {
      values[field] = null;
      continue;
    }
    const num = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isInteger(num) || num < 0) {
      return { error: `${field} must be a whole number, 0 or more` };
    }
    values[field] = num;
  }
  return { values };
}

export async function GET() {
  const bands = db
    .select()
    .from(censusBand)
    .orderBy(censusBand.minPatients)
    .all();
  return NextResponse.json(bands);
}

export async function POST(request: Request) {
  const body = await request.json();

  const night = readNightNumbers(body);
  if ("error" in night) {
    return NextResponse.json({ error: night.error }, { status: 400 });
  }

  const newBand = db
    .insert(censusBand)
    .values({
      name: body.name,
      unit: body.unit ?? "ICU",
      color: body.color ?? "green",
      minPatients: body.minPatients,
      maxPatients: body.maxPatients,
      requiredRNs: body.requiredRNs,
      requiredLPNs: body.requiredLPNs ?? 0,
      requiredCNAs: body.requiredCNAs ?? 0,
      ...night.values,
      requiredChargeNurses: body.requiredChargeNurses ?? 1,
      patientToNurseRatio: body.patientToNurseRatio ?? "2:1",
    })
    .returning()
    .get();

  return NextResponse.json(newBand, { status: 201 });
}

export async function PUT(request: Request) {
  const body = await request.json();

  if (!body.id) {
    return NextResponse.json({ error: "ID required" }, { status: 400 });
  }

  const night = readNightNumbers(body);
  if ("error" in night) {
    return NextResponse.json({ error: night.error }, { status: 400 });
  }

  const updated = db
    .update(censusBand)
    .set({
      name: body.name,
      color: body.color,
      minPatients: body.minPatients,
      maxPatients: body.maxPatients,
      requiredRNs: body.requiredRNs,
      requiredLPNs: body.requiredLPNs,
      requiredCNAs: body.requiredCNAs,
      ...night.values,
      requiredChargeNurses: body.requiredChargeNurses,
      patientToNurseRatio: body.patientToNurseRatio,
      isActive: body.isActive,
    })
    .where(eq(censusBand.id, body.id))
    .returning()
    .get();

  return NextResponse.json(updated);
}

export async function DELETE(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");

  if (!id) {
    return NextResponse.json({ error: "ID required" }, { status: 400 });
  }

  db.delete(censusBand).where(eq(censusBand.id, id)).run();
  return NextResponse.json({ success: true });
}
