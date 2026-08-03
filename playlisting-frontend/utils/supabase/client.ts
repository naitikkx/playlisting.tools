/**
 * Supabase Browser Client
 *
 * Creates a Supabase client for use in Client Components (browser-side).
 * Uses `createBrowserClient` from @supabase/ssr which automatically
 * handles cookie-based session management in the browser.
 *
 * Usage: import { createClient } from '@/utils/supabase/client'
 *        const supabase = createClient()
 */

import { createBrowserClient } from "@supabase/ssr";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const createClient = () =>
  createBrowserClient(supabaseUrl!, supabaseKey!);
