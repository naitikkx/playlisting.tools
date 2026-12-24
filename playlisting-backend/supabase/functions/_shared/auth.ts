/**
 * Shared authentication for Edge Functions: "who is calling, and may they?"
 *
 * Every function runs with a key that BYPASSES Row Level Security, so the
 * database will not protect one user's rows from another here. That makes the
 * identity check in this file the lock on the door. Two kinds of caller exist:
 *
 *   requireUser(req)  a signed-in person, proven by their Supabase JWT
 *   requireCron(req)  our own pg_cron job, proven by a shared secret
 *
 * The rule for the whole codebase: identity comes from a VERIFIED credential and
 * never from the request body. The functions used to read `user_id` from the
 * body, which meant anyone who could reach the URL could act as any user.
 */

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

/** JSON response helper shared by the functions. */
export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Pick the server key. Supabase injects two generations of it:
 *   SUPABASE_SECRET_KEYS       new style, a JSON dictionary {"default":"sb_secret_..."}
 *   SUPABASE_SERVICE_ROLE_KEY  legacy, the one that leaked into git
 *
 * Retiring the leaked key means DEACTIVATING the legacy keys, after which the
 * second variable no longer works. Preferring the new one lets that happen
 * without a code change; the fallback covers a project that has no new key yet.
 */
function serverKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (typeof keys?.default === "string" && keys.default) return keys.default;
  } catch {
    // Malformed value: fall through to the legacy key.
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}

/** Database client with full access. Always filter by user id yourself. */
export function createAdminClient(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, serverKey(), {
    // There is no browser session to store or refresh inside a function.
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Verify the caller's JWT and return their user id, or a ready-made 401.
 *
 * getUser(jwt) asks Supabase Auth to check the token, so a forged, expired or
 * signed-out session fails. So does an API key: it is valid, but it is no user.
 *
 * Usage:
 *   const auth = await requireUser(req, supabase);
 *   if (auth instanceof Response) return auth;
 *   auth.userId  // trustworthy from here on
 */
export async function requireUser(
  req: Request,
  supabase: SupabaseClient
): Promise<{ userId: string } | Response> {
  const header = req.headers.get("Authorization") ?? "";
  const jwt = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!jwt) return json({ error: "Not authenticated" }, 401);

  const { data, error } = await supabase.auth.getUser(jwt);
  if (error || !data?.user) return json({ error: "Not authenticated" }, 401);
  return { userId: data.user.id };
}

/**
 * Check the `x-cron-secret` header. Returns null when it is right, or a 401.
 *
 * Fails CLOSED: if CRON_SECRET was never set, nobody gets in. (Comparing two
 * missing values would otherwise count as a match and let everybody in.)
 */
export async function requireCron(req: Request): Promise<Response | null> {
  const expected = Deno.env.get("CRON_SECRET") ?? "";
  const given = req.headers.get("x-cron-secret") ?? "";
  if (!expected) {
    console.error("CRON_SECRET is not set; rejecting the request");
    return json({ error: "Unauthorized" }, 401);
  }
  if (!given || !(await constantTimeEqual(given, expected))) {
    return json({ error: "Unauthorized" }, 401);
  }
  return null;
}

/**
 * Compare two strings without leaking where they first differ.
 *
 * `===` stops at the first wrong character, so response times hint at how much
 * of a guess was right. Hashing both sides first gives equal-length inputs (so
 * length leaks nothing either), then XOR visits every byte no matter what.
 */
async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
