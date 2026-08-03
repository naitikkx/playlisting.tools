/**
 * POST /api/sync — trigger a per-user playlist sync.
 *
 * Security: the caller NEVER supplies a user_id. We derive it from the verified
 * session on the server, then invoke the `sync-playlists` Edge Function with the
 * user's own access token. This prevents a client from syncing another user.
 *
 * Body: { discover?: boolean }
 *   discover=true  → import the user's playlists from Spotify first, then sync
 *   discover=false → just refresh the user's existing playlists
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/utils/supabase/server";

export async function POST(request: Request) {
  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);

  // Verified identity — the source of truth for whose playlists to sync.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) {
    return NextResponse.json({ error: "No active session" }, { status: 401 });
  }

  let discover = false;
  try {
    const body = await request.json();
    discover = body?.discover === true;
  } catch {
    // No/invalid body → default to a plain refresh.
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const res = await fetch(`${supabaseUrl}/functions/v1/sync-playlists`, {
    method: "POST",
    headers: {
      // The user's own JWT — passes the Edge Function gateway's auth check.
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ user_id: user.id, discover }),
  });

  const result = await res.json().catch(() => ({}));
  return NextResponse.json(result, { status: res.ok ? 200 : 502 });
}
