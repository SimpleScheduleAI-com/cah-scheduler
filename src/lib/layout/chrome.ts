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
