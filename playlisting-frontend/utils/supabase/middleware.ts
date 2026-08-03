/**
 * Supabase Middleware Helper
 *
 * Creates a Supabase client inside Next.js middleware to refresh auth tokens.
 * Returns both the Supabase client (for session checks) and the response
 * (with updated cookies).
 *
 * This helper is called by the root middleware.ts.
 */

import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const createClient = (request: NextRequest) => {
  // Create an unmodified response.
  let supabaseResponse = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const supabase = createServerClient(supabaseUrl!, supabaseKey!, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        // Step 1: Set cookies on the request (so downstream Server Components can read them).
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );

        // Step 2: Create a fresh response that carries the updated request.
        supabaseResponse = NextResponse.next({
          request,
        });

        // Step 3: Set the same cookies on the response (so the browser stores them).
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  return { supabase, supabaseResponse };
};
