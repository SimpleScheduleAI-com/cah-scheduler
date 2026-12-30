import { NextResponse } from "next/server";
import { practiceStatus } from "@/lib/onboarding/practice-records";
import { removePractice } from "@/lib/onboarding/practice-remove";
import { startPractice } from "@/lib/onboarding/practice-start";

/**
 * Practice mode: the First-Cycle Guide's daily-management tutorial (S6). The
 * manager learns the daily tools by acting on marked examples made from the real
 * roster and published schedule.
 *
 * POST   — makes the examples (practice-start.ts).
 * GET    — where they stand, with the callout and open shift that followed from
 *          them (practice-records.ts).
 * DELETE — undoes everything that came from them; idempotent (practice-remove.ts).
 */
export async function POST() {
  const result = startPractice();
  return "refused" in result
    ? NextResponse.json(
        { error: result.refused.error },
        { status: result.refused.status },
      )
    : NextResponse.json(result, { status: 201 });
}

export async function GET() {
  return NextResponse.json(practiceStatus());
}

export async function DELETE() {
  return NextResponse.json(removePractice());
}
