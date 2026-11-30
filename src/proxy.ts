import { NextResponse, type NextRequest } from "next/server";

import {
  MAPPER_SESSION_COOKIE,
  getMapperSessionSecret,
  safeNextPath,
  verifyMapperSession,
} from "@/lib/auth/mapper-session";

/**
 * Send signed-out visitors to /login before a page loading state starts.
 * A redirect thrown inside that loading boundary never finishes, so the
 * app stays on "Loading your stores…" or "Opening store…".
 */
export function proxy(request: NextRequest) {
  const secret = getMapperSessionSecret();
  if (!secret) return NextResponse.next();

  const { pathname } = request.nextUrl;
  if (pathname === "/login" || pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  const token = request.cookies.get(MAPPER_SESSION_COOKIE)?.value;
  if (token && verifyMapperSession(token, secret)) {
    return NextResponse.next();
  }

  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  const next = `${pathname}${request.nextUrl.search}`;
  if (next !== "/") url.searchParams.set("next", safeNextPath(next));
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon.svg|icon.png|apple-icon.png|manifest.webmanifest|sw.js).*)",
  ],
};
