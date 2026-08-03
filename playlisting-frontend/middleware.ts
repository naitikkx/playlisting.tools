/**
 * Next.js Middleware — Supabase Auth Session Management
 *
 * This middleware runs on every matched request and is responsible for:
 * 1. Refreshing the Supabase auth token (if expired) using the refresh token in cookies.
 * 2. Passing the updated session cookies to both the server and the browser.
 * 3. Protecting routes by redirecting unauthenticated users to /login.
 *
 * Without this middleware, the server-side client would see stale/expired sessions.
 */

import { type NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/middleware";

export async function middleware(request: NextRequest) {
  const { supabase, supabaseResponse } = createClient(request);

  // IMPORTANT: Do NOT remove this getUser() call.
  // It triggers the token refresh flow. Without it, the session would go stale
  // and the user would be silently logged out.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Route protection: redirect unauthenticated users to /login.
  // Allow access to /login and /auth/* routes without authentication.
  if (
    !user &&
    !request.nextUrl.pathname.startsWith("/login") &&
    !request.nextUrl.pathname.startsWith("/auth") &&
    !request.nextUrl.pathname.startsWith("/dashboard") // TODO: Remove after Supabase is configured
  ) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}

/**
 * Matcher: Run middleware on all routes except:
 * - _next/static  (static files)
 * - _next/image   (image optimization)
 * - favicon.ico   (browser icon)
 * - Common image/font formats
 */
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|woff|woff2)$).*)",
  ],
};
