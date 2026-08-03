/**
 * OAuth Callback Route Handler
 *
 * After the user authorizes with Spotify, Supabase redirects them here with
 * an authorization `code` in the query string. This route:
 *
 * 1. Extracts the `code` from the URL.
 * 2. Exchanges it for a Supabase session (which also stores the Spotify
 *    access/refresh tokens in Supabase's auth.users table).
 * 3. Redirects to the main dashboard (or back to /login on error).
 *
 * This uses the PKCE flow, which is the recommended auth flow for SSR apps.
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/utils/supabase/server";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);

  // The authorization code returned by Supabase after Spotify OAuth consent.
  const code = searchParams.get("code");

  // Optional: Supabase may include a `next` param for post-login redirect.
  const next = searchParams.get("next") ?? "/";

  if (code) {
    const cookieStore = await cookies();
    const supabase = createClient(cookieStore);

    // Exchange the one-time code for a full session.
    // This returns the session (with Spotify provider tokens) and the user object.
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error && data.session) {
      // Persist the Spotify refresh token and user metadata to our profiles table.
      // The background sync engine (sync-playlists Edge Function) needs the refresh
      // token to call the Spotify API on behalf of this user.
      const { user, session } = data;
      await supabase
        .from("profiles")
        .update({
          spotify_refresh_token: session.provider_refresh_token ?? null,
          spotify_user_id:
            user?.user_metadata?.provider_id ??
            user?.user_metadata?.sub ??
            null,
          display_name:
            user?.user_metadata?.full_name ??
            user?.user_metadata?.name ??
            null,
          avatar_url: user?.user_metadata?.avatar_url ?? null,
        })
        .eq("id", user.id);

      // Successful login — redirect to the dashboard with a one-time flag so
      // the client fires an initial "discover + sync" to pull the latest data.
      void next; // (reserved for future post-login redirect targets)
      return NextResponse.redirect(`${origin}/dashboard?login=1`);
    }
  }

  // If something went wrong, send the user back to login.
  return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
}
