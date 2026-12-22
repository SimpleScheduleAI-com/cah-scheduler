"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { DemoAccount } from "@/lib/auth/demo-accounts";
import { useSession } from "@/lib/auth/use-session";

interface LoginFormProps {
  defaultEmail: string;
  defaultPassword: string;
  /** The demo logins to offer; empty (no picker) unless DEMO_PREFILL is on. */
  demoAccounts: DemoAccount[];
  /** The manager pages are open without a login (AUTH_SCOPE=nurse_only). */
  managerViewOpen: boolean;
}

function LoginFormInner({
  defaultEmail,
  defaultPassword,
  demoAccounts,
  managerViewOpen,
}: LoginFormProps) {
  const router = useRouter();
  const { refresh } = useSession();
  const searchParams = useSearchParams();
  const next = searchParams.get("next");

  const [email, setEmail] = useState(defaultEmail);
  const [password, setPassword] = useState(defaultPassword);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // The demo login now in the fields. Read from the fields, so the picker and
  // the caption clear by themselves when someone types or clears them.
  const selectedDemo = demoAccounts.find(
    (a) => a.email === email && a.password === password,
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? "Invalid credentials");
        setSubmitting(false);
        return;
      }
      const data = (await res.json()) as { role: "manager" | "nurse" };
      const destination = data.role === "manager" ? (next ?? "/") : "/my";
      // The session provider read /api/auth/me before this login; read it again
      // so the page opened next (/my) knows who is signed in without a reload.
      await refresh();
      router.push(destination);
    } catch {
      setError("Something went wrong. Please try again.");
      setSubmitting(false);
    }
  }

  function loginAsManager() {
    setEmail("");
    setPassword("");
    setError(null);
  }

  function chooseDemoAccount(chosenEmail: string) {
    const account = demoAccounts.find((a) => a.email === chosenEmail);
    setEmail(account?.email ?? "");
    setPassword(account?.password ?? "");
    setError(null);
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <h1
          className="text-2xl font-semibold"
          style={{ fontFamily: "var(--font-fraunces)" }}
        >
          SimpleScheduleAI
        </h1>
        <p className="text-muted-foreground text-sm">
          Sign in to your scheduling workspace.
        </p>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {demoAccounts.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="demo-account">Demo sign-in</Label>
              <select
                id="demo-account"
                value={selectedDemo?.email ?? ""}
                onChange={(e) => chooseDemoAccount(e.target.value)}
                className="border-input dark:bg-input/30 focus-visible:border-primary focus-visible:ring-primary/20 h-10 w-full min-w-0 rounded-lg border-2 bg-transparent px-3 text-base shadow-sm outline-none focus-visible:ring-4 md:text-sm"
              >
                <option value="">Choose a demo user</option>
                {demoAccounts.map((a) => (
                  <option key={a.email} value={a.email}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          {selectedDemo && (
            <p className="text-muted-foreground text-xs">
              {`Demo ${selectedDemo.role} — credentials pre-filled`}
            </p>
          )}

          {error && (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          )}

          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? "Signing in…" : "Log in"}
          </Button>

          <div className="text-center">
            <button
              type="button"
              onClick={loginAsManager}
              className="text-primary text-sm underline-offset-4 hover:underline"
            >
              Log in as manager
            </button>
          </div>
        </form>
        {managerViewOpen && (
          <p className="mt-4 text-center">
            <Link
              href="/dashboard"
              className="text-primary text-sm underline-offset-4 hover:underline"
            >
              Manager view (no sign-in needed)
            </Link>
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export function LoginForm(props: LoginFormProps) {
  // useSearchParams must sit under a Suspense boundary in the App Router.
  return (
    <Suspense fallback={<Card className="w-full max-w-sm p-6">Loading…</Card>}>
      <LoginFormInner {...props} />
    </Suspense>
  );
}
