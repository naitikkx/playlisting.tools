/**
 * POST /api/placements — proxy for scheduled placements (create, undo, cancel...).
 *
 * Checks the session, then forwards the action to the `placements` Edge
 * Function with the user's own access token. That token is the identity: the
 * function verifies it itself, so no user_id is sent.
 *
 * Body: { action, ... }. Every action is documented at the top of
 * playlisting-backend/supabase/functions/placements/index.ts
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/utils/supabase/server";

export async function POST(request: Request) {
  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);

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

  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const res = await fetch(`${supabaseUrl}/functions/v1/placements`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  const result = await res.json().catch(() => ({}));
  return NextResponse.json(result, { status: res.ok ? 200 : res.status });
}
