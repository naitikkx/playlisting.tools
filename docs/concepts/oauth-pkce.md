---
title: OAuth and the PKCE Flow
type: concept
tags: [auth, oauth, spotify, supabase, security]
created: 2026-08-19
updated: 2026-12-25
sources: []
code: [playlisting-frontend/app/login/page.tsx, playlisting-frontend/app/auth/callback/route.ts]
---

# OAuth and the PKCE Flow

## The idea

OAuth exists to answer one question: *how does an app act on your behalf at another service
without ever learning your password?* You never type your Spotify password into this app. Instead
Spotify authenticates you itself and hands us a **token** — a scoped, revocable, expiring
credential that says "this app may read and edit this user's playlists."

The naive version of this (the "implicit flow") sends the token straight back through the browser
URL, where extensions, history, and referrer headers can see it. **PKCE** (Proof Key for Code
Exchange, "pixie") fixes that with a two-step handshake:

1. Before redirecting, the client invents a random secret — the **verifier** — keeps it, and sends
   only its hash — the **challenge** — to Spotify.
2. Spotify sends back a one-time **authorization code**, not a token. A code is useless alone.
3. The client exchanges code + original verifier for the real token. Spotify hashes the verifier
   and checks it matches the challenge from step 1.

An attacker who steals the code in transit can't spend it: they don't have the verifier, which
never left the client. It's a "prove you're the same party who started this" mechanism, and it's
the recommended flow for browser and SSR apps — which is exactly what we are.

## Two tokens, and why the difference matters here

- **Access token** — short-lived (~1 hour), used on each API call.
- **Refresh token** — long-lived, used to mint new access tokens.

The refresh token is what makes **background work** possible. Our cron sync runs every 15 minutes
whether or not the curator has a browser open; without a stored refresh token, the moment their
session expired the sync would stop. So at login we capture the refresh token into our own
`profiles` table, and the edge functions later trade it for a fresh access token whenever they need
Spotify. That single capture is the hinge the whole background architecture hangs on.

It's also why **all Spotify writes are server-side**: exchanging a refresh token requires the
Spotify **client secret**, which can never reach a browser. See [[the-two-write-paths]].

## Where it lives in our code

| Step | Location |
| ---- | -------- |
| Kick off consent | `app/login/page.tsx:24` — `supabase.auth.signInWithOAuth` |
| Scopes we request | `app/login/page.tsx:29` — private + collaborative playlist read/write |
| Where Spotify returns the user | `app/login/page.tsx:32` — `redirectTo: /auth/callback` |
| Code → session exchange | `app/auth/callback/route.ts:34` — `exchangeCodeForSession` |
| **Capture the refresh token** | `app/auth/callback/route.ts:44` — into `profiles` |
| Kick off the first import | `app/auth/callback/route.ts:60` — `/dashboard?login=1` |
| Keep the session alive | `middleware.ts:23` — `getUser()` on every request |

Supabase handles verifier/challenge generation for us — we never touch them directly. What we add
is the one thing Supabase can't know we need: persisting `provider_refresh_token` where our
*backend* can reach it.

`middleware.ts:23` looks like a redundant call whose result is often ignored — it isn't. Calling
`getUser()` is what triggers the token refresh and rewrites the session cookies. Remove it and
users get silently logged out when their access token expires. The comment above it says so in
capitals for good reason.

The same middleware is the route guard: everything except `/login` and `/auth/*` redirects a
sessionless visitor to `/login`. (`/dashboard` was once exempted by a leftover line; a visitor
saw an empty shell, since [[row-level-security]] returned no rows. The exemption is gone.)

Related: [[row-level-security]] · [[auth-flow]] · [[the-two-write-paths]]
