/**
 * Reads the signed-in user from /api/auth/me. Plain function (no React) so the
 * session provider can call it on mount and again after a login, and so it can
 * be tested without rendering.
 *
 * Any failure is "no session": AUTH_ENABLED off answers 401, and a network
 * hiccup must not crash the app.
 */
import type { SessionUser } from "@/lib/auth/use-session";

export async function fetchSession(
  fetchImpl: typeof fetch = fetch,
): Promise<SessionUser | null> {
  try {
    const res = await fetchImpl("/api/auth/me");
    if (!res.ok) return null;
    return ((await res.json()) as SessionUser | null) ?? null;
  } catch {
    return null;
  }
}
