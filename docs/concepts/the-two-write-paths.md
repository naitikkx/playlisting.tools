---
title: The Two Paths (Reads vs Writes)
type: concept
tags: [architecture, security, data, api]
created: 2026-08-19
updated: 2026-12-25
sources: []
code: [playlisting-frontend/utils/supabase/queries.ts, playlisting-frontend/app/api/playlist-actions/route.ts, playlisting-backend/supabase/functions/_shared/spotify.ts]
---

# The Two Paths (Reads vs Writes)

The single asymmetry that explains this codebase's shape: **reads go straight from the browser to
Postgres; writes take a three-hop detour through a server.** Once you see why, the presence of
`/api/playlist-actions` and the *absence* of `/api/playlists` both stop looking arbitrary.

## The two paths

```
READ                                  WRITE
────                                  ─────
browser                               browser
   │  supabase-js, user's JWT            │  fetch("/api/playlist-actions")
   ▼                                     ▼
Postgres  ← RLS decides                Next.js route  ← checks the session, forwards the JWT
   │                                     ▼
   ▼                                  Edge function ← holds SPOTIFY_CLIENT_SECRET
back to the browser                      ▼
                                      Spotify  ← source of truth
                                         ▼
                                      Postgres (reconcile)
```

Reads: one hop, no server code. `queries.ts:26` and its siblings just call `createClient()`
(`utils/supabase/client.ts:18`) and query. Writes: three hops before anything changes.

## Why reads need no server

[[row-level-security]] does the job a read API would exist to do. A read endpoint's real work is
attaching `WHERE user_id = …`; RLS attaches it in the database, using the identity inside the
user's JWT. So a read route would be a pass-through that adds latency and a place for bugs.

That's why `utils/supabase/queries.ts` is 361 lines of plain queries with no HTTP layer under it,
and why the analytics charts — genuinely complex derivations over `track_history` and
`playlist_stats` — still need no backend code.

## Why writes cannot do the same

Not because writing is riskier. Because of one hard constraint:

**Refreshing a Spotify access token requires the Spotify client secret.**

Access tokens expire hourly. To get a new one you POST to `accounts.spotify.com/api/token` with an
HTTP Basic header built from `client_id:client_secret` (`_shared/spotify.ts:17`). That secret
authenticates *our application* to Spotify. Ship it to a browser and anyone can extract it and
impersonate the app — and unlike a user token, it can't be scoped or cheaply revoked without
breaking every user at once.

The secret must therefore live somewhere users can't read: a Supabase secret, available only
inside [[edge-functions]]. Every Spotify call needs a token, every token needs a refresh, every
refresh needs the secret — so **every Spotify write is server-side, transitively.**

Note this is *not* a "writes are dangerous" argument. `searchTracks` is a pure read and still goes
the write path (`playlist-actions/index.ts:95`), because it too calls Spotify and therefore needs
a token. The real dividing line isn't read-vs-write at all:

> **Does this touch Spotify?** → server path. **Only our own Postgres?** → browser path.

## The exception that stopped being one

For a long time one write took the read path: `scheduleRemoval` was a plain insert from the
browser into `scheduled_tasks`. It fitted the rule (a promise touches no Spotify API, so it needs
no secret) and RLS's `WITH CHECK (auth.uid() = user_id)` made it safe.

It no longer exists, and the reason sharpens the rule. Creating a placement job
(`createPlacements` in `utils/placements.ts:292`) now needs things only a server can be trusted
with: a Spotify lookup to prove the track exists and fetch its real name, validation that must
not be skippable, and a single "now" for all the jobs in one request. So the dividing line is
better stated as:

> **Does it need Spotify, or a rule that must hold?** → server path.
> **Only reading our own Postgres?** → browser path.

Since migration `009` the browser has no write policy left on any table except its own profile
row, which the login callback needs ([[auth-flow]]). Reads are unchanged. See
[[scheduling-and-the-worker]] and [[0007-placement-jobs-and-safe-removal]].

## What the middle hop is actually for

Given the edge function already holds the secret, why does a Next.js route sit in between?

**Turning a cookie into a credential.** The route reads the session cookie, confirms there is a
signed-in user (`getUser()` in `app/api/playlist-actions/route.ts:21`), and forwards that user's
access token in the `Authorization` header. It sends no `user_id`; `/api/sync`'s header comment
states it outright: *"nobody supplies a user_id."* The edge function then verifies the token
itself (`requireUser`, see [[auth-flow]]).

This replaced an earlier design in which the route stamped `{...body, user_id}` and the function
believed it. That was only as safe as the assumption that nothing but our route could reach the
function.

It lives in Next.js because session cookies are a `@supabase/ssr` concern, and it stays separate
from the edge function so the function never parses cookies.
Three layers, three jobs — [[the-action-layer]] has the full breakdown.

## Consequences to remember

- **Adding a read feature costs no backend work.** Write a query in `queries.ts` and RLS secures it.
- **Adding a Spotify capability costs three edits** — an edge-function branch, a client helper,
  and (if the AI should reach it) a tool declaration plus a gate.
- **`user_id` is never a parameter at all.** Identity travels as a verified token, never as a
  field in a body.
- **A leaked publishable key is survivable; a leaked client secret is not.** The publishable key
  is meant to be public — RLS is what protects the data behind it.

Related: [[row-level-security]] · [[edge-functions]] · [[the-action-layer]] · [[oauth-pkce]]
