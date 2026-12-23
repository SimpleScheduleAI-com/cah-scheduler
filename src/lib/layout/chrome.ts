/**
 * Which routes get the manager chrome: the sidebar and its menu button, and the
 * first-schedule pop-up. The login page and the nurse portal (/my*) have their
 * own layouts and get none of it. The one place this is decided.
 */
export function hasManagerChrome(pathname: string | null): boolean {
  if (!pathname) return true;
  const isLogin = pathname === "/login" || pathname.startsWith("/login/");
  return !isLogin && !isNursePortal(pathname);
}

/**
 * The demo strip resets the whole hospital, so it is the manager's (and the login
 * page's). Nurse pages do not ask whether this is the demo: the server refuses a
 * nurse that question (403).
 */
export function showsDemoBanner(pathname: string | null): boolean {
  return !isNursePortal(pathname);
}

function isNursePortal(pathname: string | null): boolean {
  return pathname === "/my" || !!pathname?.startsWith("/my/");
}

/**
 * The sidebar's Log out button is the manager's. On the demo a nurse signed in
 * on another tab shares the browser's one session; she is not the signed-in
 * manager, and logging out here would end her session there.
 */
export function showsManagerLogout(
  user: { role: "manager" | "nurse" } | null,
): boolean {
  return user?.role === "manager";
}
