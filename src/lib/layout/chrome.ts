/**
 * Which routes get the manager chrome: the sidebar and its menu button, and the
 * first-schedule pop-up. The login page and the nurse portal (/my*) have their
 * own layouts and get none of it. The one place this is decided.
 */
export function hasManagerChrome(pathname: string | null): boolean {
  if (!pathname) return true;
  const isLogin = pathname === "/login" || pathname.startsWith("/login/");
  const isNursePortal = pathname === "/my" || pathname.startsWith("/my/");
  return !isLogin && !isNursePortal;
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
