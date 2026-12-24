---
title: The Auth Flow
type: system
tags: [auth, spotify, supabase, session]
created: 2026-08-19
updated: 2026-12-25
sources: [playlist-scheduler-spec]
code: [playlisting-frontend/app/login/page.tsx, playlisting-frontend/app/auth/callback/route.ts, playlisting-frontend/middleware.ts, playlisting-backend/supabase/functions/_shared/auth.ts, playlisting-backend/supabase/migrations/010_cron_with_vault.sql, playlisting-backend/supabase/config.toml]
---

# The Auth Flow

How a curator goes from "never seen this app" to "their playlists are on screen", and how every
later request proves who is making it. The concept behind login is [[oauth-pkce]]; this page is
the concrete wiring.

## The happy path

```
/login
  └─ signInWithOAuth({provider:"spotify", redirectTo:/auth/callback})   login/page.tsx:24
       └─ Spotify consent screen  (user approves the requested scopes)
            └─ /auth/callback?code=…
                 ├─ exchangeCodeForSession(code)         callback/route.ts:34
                 ├─ UPDATE profiles SET spotify_refresh_token…   :43   ← the critical step
                 └─ redirect /dashboard?login=1                  :60
                      └─ LoginSyncTrigger fires a one-time discover+sync
                           └─ playlists appear
```

## The two steps that matter

**1. Capturing the refresh token** (`callback/route.ts:43`, the `.update` on `profiles`). Supabase
would happily manage the session without this. We copy `session.provider_refresh_token` into our
own `profiles` table because **our backend needs Spotify access when the user isn't there** — the
15-minute cron sync and the placement worker both run with no browser and no session. Skip this
write and every background feature dies quietly.

This is also the **one write the browser session is still allowed to make**. Every other table is
read-only to the browser ([[the-two-write-paths]]); the "Users can update their own profile"
policy stays precisely so this callback can run with the user's own session.

The same update stores `spotify_user_id`, which the sync engine later uses to tell *owned*
playlists from merely followed ones.

**2. Keeping the session alive** (`middleware.ts:23`, `getUser()`). It runs on every matched request.
Its return value is often unused — the *call* is the point: it triggers the token refresh and
rewrites session cookies for both server and browser. Delete it and users get logged out when
their access token expires.

## Route protection

`middleware.ts:28-31` redirects unauthenticated users to `/login`, exempting only `/login` and
`/auth/*`. `/dashboard` used to be exempted as well, a leftover from before Supabase was
configured; the shell rendered empty for a sessionless visitor because [[row-level-security]]
returned no rows, so it was never a data leak, but the guard now covers it.

A consequence of the same middleware: because it also matches `/api/*`,
unauthenticated API calls get a **307 redirect to `/login`** rather than reaching the `401` branch
inside the route handlers. The client helpers then receive an HTML login page where they expected
JSON: `postAction` (`utils/actions.ts:9`) swallows the parse failure and sees an empty success.
Only surfaces on a session that expires mid-use.

## The scopes

Requested at `login/page.tsx:29` (`scopes`) — read access to private and collaborative playlists
(`playlist-read-private`, `playlist-read-collaborative`) and write access to public and private
ones. A scope added later only takes effect after the user signs in again: the token Spotify
already issued keeps the old list.
Spotify shows the user exactly this list on the consent screen, and the resulting token can do
nothing beyond it. Scopes are the outermost guardrail: **even a totally compromised app could not
touch a user's saved albums or listening history**, because the token was never granted that
power. Compare the in-app layers in [[0003-guardrails-in-code-not-prompt]].

## After login: how each request proves who is calling

Edge functions use a database key that **bypasses RLS**, so the database will not keep one user's
rows from another there. The identity check at the top of each function is the lock on the door,
and the rule is: **identity comes from a verified credential, never from the request body.**
There are exactly two kinds of caller.

```
a signed-in person                         our own scheduler
──────────────────                         ─────────────────
browser ─▶ /api/* route                    pg_cron ─▶ net.http_post
  getUser() checks the session               reads URL + secret from Vault
  forwards the user's access token           sends header  x-cron-secret
        │  Authorization: Bearer <JWT>             │
        ▼                                          ▼
  requireUser(req)   auth.ts:64            requireCron(req)   auth.ts:83
  asks Supabase Auth to verify the JWT     compares with the CRON_SECRET secret
  → { userId }                             → allowed, or 401
```

**`requireUser`** (`_shared/auth.ts:64`) calls `supabase.auth.getUser(jwt)`. A forged, expired or
signed-out token fails; so does a project API key, which is valid but is nobody. The Next.js
routes are thin on purpose: they check there is a session and forward its access token
(`app/api/placements/route.ts:45`, the `Authorization` header). They send no `user_id`, and a
`user_id` in a body is ignored by every function. Before this, the functions read `user_id` from
the body, which (as the header of `_shared/auth.ts` puts it) meant anyone who could reach the URL
could act as any user.

**`requireCron`** (`_shared/auth.ts:83`) guards the functions only the scheduler may call. Two
details carry the weight. It **fails closed**: if `CRON_SECRET` was never set, nobody gets in
(two missing values would otherwise compare equal). And the comparison is constant-time
(`constantTimeEqual`, `auth.ts:103`): both sides are hashed first, so neither the length nor the
position of the first wrong character leaks through response times.

`sync-playlists` serves both kinds of caller, and the **credential picks the mode, never the
body** (`sync-playlists/index.ts:677`, the `x-cron-secret` check): with the cron header it sweeps
the stalest playlists of all users; with a JWT it can only sync that user's own.

### Why the scheduler carries a password and not a key

The cron jobs used to send the `service_role` key, written into the migration SQL. That key opens
the whole database, and committing the file published it. Now the job sends a secret that is good
for one thing ("start the worker"), and the SQL holds no secret at all: `010_cron_with_vault.sql`
schedules a statement that reads the project URL and the secret from **Supabase Vault** (encrypted
storage inside Postgres) each time it runs (`010_cron_with_vault.sql:57`, `cron.schedule`). The
migration refuses to run if the Vault entries are missing (`:39`, `RAISE EXCEPTION`), because a
job that fails every minute where nobody looks is worse than no job.

`serverKey` (`_shared/auth.ts:35`) prefers the new-style secret key Supabase injects and falls
back to the legacy one, so retiring the leaked key needs no code change.

### Two checks, not one

The Supabase gateway can verify a JWT before our code runs (`verify_jwt` in `config.toml`). It is
on for functions only people call, and off for the three the scheduler calls, since pg_cron sends
no JWT. It is a useful first filter and no more than that: the gateway also accepts project API
keys, which is why every function still identifies its caller itself.

Related: [[oauth-pkce]] · [[sync-engine]] · [[row-level-security]] · [[edge-functions]] ·
[[scheduling-and-the-worker]]
