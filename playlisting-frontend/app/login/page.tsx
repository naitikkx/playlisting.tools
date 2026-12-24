/**
 * Login Page — Spotify OAuth Entry Point
 *
 * A clean login page with a single "Sign in with Spotify" button.
 * When clicked, it triggers Supabase's OAuth flow for the Spotify provider,
 * requesting the scopes needed for playlist management.
 */

"use client";

import { BrandMark, PoweredBy } from "@/components/Brand";
import { createClient } from "@/utils/supabase/client";
import { useState, useSyncExternalStore } from "react";

/**
 * Why the last sign-in attempt failed, read from the address bar.
 *
 * A failed sign-in comes back to this page in one of two ways:
 *   ?error=auth_callback_failed          our own /auth/callback gave up
 *   #error_description=Error+getting...  Supabase Auth says what went wrong
 * The part after # never reaches the server, so it can only be read here, in
 * the browser. Returns null when the page was opened normally.
 */
function readSignInFailure(): string | null {
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const query = new URLSearchParams(window.location.search);
  const detail = hash.get("error_description") ?? query.get("error_description");
  if (!detail && !hash.get("error") && !query.get("error")) return null;

  if (detail?.includes("user profile from external provider")) {
    return "Spotify would not share this account's profile with the app. Access is limited to approved accounts for now. Try a different Spotify account below.";
  }
  if (detail?.includes("user email from external provider")) {
    return "Spotify did not share an email address for this account, so sign-in could not finish. Try a different Spotify account below.";
  }
  return detail
    ? `Sign-in didn't complete: ${detail}`
    : "Sign-in didn't complete. Try again.";
}

// The address bar doesn't change while this page is open, so there is nothing
// to subscribe to. useSyncExternalStore is used for its other job: giving the
// server render (which has no address bar) a safe value of its own.
const subscribeToNothing = () => () => {};

export default function LoginPage() {
  // Which button is busy. Both are disabled while either one is.
  const [pending, setPending] = useState<"continue" | "switch" | null>(null);
  const isLoading = pending !== null;
  const [requestError, setError] = useState<string | null>(null);
  const [failureDismissed, setFailureDismissed] = useState(false);
  const previousFailure = useSyncExternalStore(
    subscribeToNothing,
    readSignInFailure,
    () => null
  );
  // A fresh attempt hides the old attempt's message.
  const error = requestError ?? (failureDismissed ? null : previousFailure);

  /**
   * Start the Spotify sign-in.
   *
   * Spotify remembers who is signed in on this browser. Once that account has
   * approved the app, Spotify sends it straight back without showing anything,
   * so there is no moment to notice "that's the wrong account".
   *   switchAccount = false  go straight through with that account
   *   switchAccount = true   ask Spotify to show its confirmation screen, which
   *                          names the signed-in account and has a "Not you?"
   *                          link to log out and sign in as someone else
   */
  const handleSpotifyLogin = async (switchAccount: boolean) => {
    setPending(switchAccount ? "switch" : "continue");
    setError(null);
    setFailureDismissed(true);

    const supabase = createClient();

    const { error } = await supabase.auth.signInWithOAuth({
      provider: "spotify",
      options: {
        // These scopes grant read access to private and collaborative playlists and
        // write access to modify both public and private playlists.
        scopes:
          "playlist-read-private playlist-read-collaborative playlist-modify-public playlist-modify-private",
        // Redirect back to our app after Spotify consent.
        redirectTo: `${window.location.origin}/auth/callback`,
        // Extra parameters are passed on to Spotify's own sign-in address.
        // show_dialog is Spotify's switch for "always show the screen".
        queryParams: switchAccount ? { show_dialog: "true" } : undefined,
      },
    });

    if (error) {
      setError(error.message);
      setPending(null);
    }
    // If successful, the browser will be redirected to Spotify's consent page.
    // No need to set isLoading back to false.
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background py-10">
      {/* Subtle animated background glow */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-accent/5 rounded-full blur-3xl animate-pulse" />
      </div>

      <div className="relative z-10 w-full max-w-md px-6">
        {/* Card */}
        <div className="bg-surface/80 backdrop-blur-xl border border-border rounded-2xl p-8 shadow-2xl">
          {/* Header */}
          <div className="text-center mb-8">
            <BrandMark size={72} className="mx-auto mb-4" />
            <h1 className="text-2xl font-bold text-foreground tracking-tight">
              Playlisting Command Center
            </h1>
            <p className="text-muted mt-2 text-sm">
              AI-powered playlist curation for Spotify
            </p>
          </div>

          {/* Error message */}
          {error && (
            <div role="alert" className="mb-6 p-3 rounded-lg bg-danger/10 border border-danger/20 text-danger text-sm text-center">
              {error}
            </div>
          )}

          {/* Sign in button */}
          <button
            onClick={() => handleSpotifyLogin(false)}
            disabled={isLoading}
            className="w-full flex items-center justify-center gap-3 px-6 py-3.5 rounded-xl
                       bg-accent hover:bg-accent-hover
                       text-on-solid font-semibold text-base
                       transition-colors duration-200 ease-out
                       disabled:opacity-60 disabled:cursor-not-allowed
                       cursor-pointer"
          >
            {pending === "continue" ? (
              <>
                {/* Spinner */}
                <svg
                  className="animate-spin h-5 w-5"
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                  />
                </svg>
                Connecting to Spotify...
              </>
            ) : (
              <>
                {/* Spotify icon */}
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 2C6.477 2 2 6.477 2 12s4.477 10 10 10 10-4.477 10-10S17.523 2 12 2zm4.586 14.424a.622.622 0 01-.857.207c-2.348-1.435-5.304-1.76-8.785-.964a.623.623 0 01-.277-1.215c3.809-.87 7.076-.496 9.712 1.115a.623.623 0 01.207.857zm1.224-2.719a.779.779 0 01-1.072.257c-2.687-1.652-6.785-2.131-9.965-1.166a.78.78 0 01-.453-1.492c3.632-1.102 8.147-.568 11.234 1.328a.78.78 0 01.256 1.073zm.105-2.835C14.692 8.95 9.375 8.775 6.297 9.71a.934.934 0 11-.542-1.79c3.533-1.072 9.404-.865 13.115 1.338a.934.934 0 01-.955 1.611z" />
                </svg>
                Continue with Spotify
              </>
            )}
          </button>
          <p className="mt-2 text-center text-xs text-muted">
            Uses the Spotify account already signed in on this browser.
          </p>

          {/* The other way in: let Spotify show who is signed in, and switch. */}
          <button
            onClick={() => handleSpotifyLogin(true)}
            disabled={isLoading}
            className="mt-4 w-full rounded-xl border border-border-strong px-6 py-3
                       text-sm font-medium text-foreground
                       transition-colors duration-200 ease-out hover:bg-raised
                       disabled:opacity-60 disabled:cursor-not-allowed
                       cursor-pointer"
          >
            {pending === "switch"
              ? "Opening Spotify..."
              : "Use a different Spotify account"}
          </button>
          <p className="mt-2 text-center text-xs text-muted">
            Spotify shows which account is signed in. Choose &ldquo;Not
            you?&rdquo; there to log out and sign in with another.
          </p>

          {/* Footer */}
          <p className="text-center text-muted text-xs mt-6">
            We only request access to manage your playlists.
            <br />
            No personal data is stored externally.
          </p>
        </div>

        {/* Branding */}
        <p className="text-center text-muted text-xs mt-6">
          Playlisting Tools &middot; Curator Command Center
        </p>
        <PoweredBy variant="full" className="mt-6" />
      </div>
    </div>
  );
}
