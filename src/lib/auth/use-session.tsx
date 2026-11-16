"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { fetchSession } from "@/lib/auth/fetch-session";

/**
 * Session provider + hook, mirroring the onboarding provider pattern: fetch
 * /api/auth/me on mount, expose { user, loading, logout, refresh }. `refresh`
 * reads /api/auth/me again; the login form awaits it after a successful login so
 * the page it opens (/my) already knows who is signed in.
 *
 * When AUTH_ENABLED is off, /api/auth/me returns 401 — the provider must treat
 * that as "no session" (user = null) and NOT redirect or crash. The rest of the
 * app is fully usable without a session in that mode.
 */

export interface SessionUser {
  id: string;
  email: string;
  role: "manager" | "nurse";
  staffId: string | null;
  name: string;
  /**
   * The linked staff row's employmentType (e.g. "per_diem", "full_time"), or
   * null for managers. Drives per_diem-only nurse UI such as the Availability
   * tab.
   */
  employmentType: string | null;
}

interface SessionContextValue {
  user: SessionUser | null;
  loading: boolean;
  logout: () => Promise<void>;
  /** Re-reads /api/auth/me (after a login). */
  refresh: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    // No session (401 when AUTH_ENABLED is off) or a network hiccup is null: no crash.
    fetchSession().then((data) => {
      if (cancelled) return;
      setUser(data);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const refresh = useCallback(async () => {
    setUser(await fetchSession());
    setLoading(false);
  }, []);

  const logout = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      /* best effort — navigate to login regardless */
    }
    setUser(null);
    router.push("/login");
  }, [router]);

  const value = useMemo<SessionContextValue>(
    () => ({ user, loading, logout, refresh }),
    [user, loading, logout, refresh],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error("useSession must be used within a SessionProvider");
  }
  return ctx;
}
