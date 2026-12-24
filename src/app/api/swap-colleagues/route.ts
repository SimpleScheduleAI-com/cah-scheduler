import { NextResponse } from "next/server";
import { staffWhoCanSignIn } from "@/lib/auth/can-sign-in";
import { swapColleagues } from "@/lib/swap/swap-colleagues";

/**
 * GET /api/swap-colleagues?assignmentId=…: with whom this shift could be swapped,
 * and which nurses can sign in to answer. Managers only (nurses are refused by
 * lib/auth/roles.ts; theirs is /api/my/swap-options). It served the manager's
 * swap window; no page reads it since that was removed (1.37.1).
 */
export async function GET(request: Request) {
  const assignmentId =
    new URL(request.url).searchParams.get("assignmentId") ?? "";
  const answer = swapColleagues(assignmentId);
  return answer
    ? NextResponse.json({ ...answer, canSignIn: staffWhoCanSignIn() })
    : NextResponse.json(
        { error: "That shift was not found." },
        { status: 404 },
      );
}
