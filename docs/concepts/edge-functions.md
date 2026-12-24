---
title: Edge Functions
type: concept
tags: [backend, deno, serverless, supabase, architecture]
created: 2026-08-19
updated: 2026-12-25
sources: []
code: [playlisting-backend/supabase/functions/_shared/spotify.ts, playlisting-backend/supabase/migrations/003_setup_pg_cron.sql]
---

# Edge Functions

## The idea

An **edge function** is a small piece of server code with no server: you upload a file, the
platform runs it on demand, and you never provision, patch, or scale a machine. "Edge" means it
runs at whichever datacenter is nearest the caller — or, for Supabase, near the *database*, which
matters more for us since almost every request here is database-bound.

Supabase's run on **Deno**, not Node. Practical differences worth knowing:

- **Imports are URLs.** `import { createClient } from "https://esm.sh/@supabase/supabase-js@2"`
  (`ai-chat/index.ts:21`). No `package.json`, no `node_modules`, no install step — the runtime
  fetches and caches the module. Fewer moving parts; the tradeoff is that a dependency's version
  is pinned in a string rather than a lockfile.
- **Web-standard APIs.** `fetch`, `Request`, `Response`, `btoa` are built in — the same primitives
  as a browser. `refreshSpotifyToken` (`_shared/spotify.ts:12`) uses `fetch` and `btoa` and would
  run unmodified in a browser, if only the client secret were allowed there.
- **The entry point is a request handler.** `Deno.serve(async (req) => …)` — one function in, one
  `Response` out. All four of ours end that way.
- **Secrets come from the environment.** `Deno.env.get("SPOTIFY_CLIENT_SECRET")`, set via
  `supabase secrets set` and never committed.

## Stateless, and why that shapes the code

Each invocation may hit a **cold start** — a fresh isolate with nothing in memory. So:

- **No in-memory state between requests.** Nothing can be cached in a module-level variable and
  relied upon; the next call may land on a different isolate. This is why the AI conversation is
  resent in full on every turn (see [[manual-tool-use-loop]]) rather than being held server-side.
- **No long-running work.** There's a per-invocation time budget, which is exactly why the sync
  engine processes a bounded `BATCH_SIZE = 20` per run instead of looping over every playlist —
  see [[sync-engine]].
- **Keep dependencies few.** Every import is fetched on a cold start. Our functions import
  essentially one library, which is a stated reason for [[0002-manual-loop-over-langchain]].

## Why this logic isn't in Next.js

Next.js has API routes; we use them. But three things push the real work into edge functions:

1. **No browser to depend on.** The cron sync and the scheduled-task worker run with nobody
   logged in. They are invoked by Postgres itself, not by a page.
2. **Proximity to the database.** The sync engine and the AI tools make many round trips per
   invocation. Running next to Postgres makes those cheap.
3. **Client-agnostic.** The Telegram bot (M6) and any MCP server ([[0005-mcp-deferred-to-m6]])
   call the same functions. Logic living in a Next.js route would be reachable only from the web
   app.

So the division is: **Next.js routes stamp identity, edge functions do the work.** Our
`/api/*` routes are thin on purpose — see [[the-two-write-paths]].

## Being called by the database

The most unusual caller is Postgres. `pg_cron` schedules jobs *inside* the database and `pg_net`
lets SQL make HTTP requests, so a cron row can POST to a function URL
(`010_cron_with_vault.sql:57`, `cron.schedule`, sets up the 15-minute sync and the one-minute
placement worker; migrations `003` and `004` were the first versions of the same idea).

No external scheduler, no extra service — the database wakes the code up.

> [!warning] The trap in this pattern
> `pg_net` calls from outside any session, so the request has to carry *some* credential. The
> first versions (`003`, `004`) put the **`service_role` key in the SQL itself**, and committing
> the migration published it. The fix is two ideas together: the job sends a narrow password
> (`x-cron-secret`) instead of a key that opens the database, and the SQL reads that password
> from Supabase Vault when it runs instead of containing it. [[auth-flow]] has the wiring. The
> lesson generalises: a credential that a scheduler needs should be scoped to "start this job"
> and stored where the schedule can read it, never written into the schedule.

## The `service_role` key and its cost

Edge functions talk to Postgres with a server key (`createAdminClient` in `_shared/auth.ts:46`)
that **bypasses RLS entirely**. It has to: the cron sync acts for a user who has no session.

The price is that the database stops protecting you, so every query must filter by `user_id` by
hand. [[row-level-security]] covers the resulting inversion — never hand-filter in the browser,
always hand-filter in an edge function.

## Ours

| Function | Job |
| -------- | --- |
| `sync-playlists` | Spotify → Postgres cache; also captures follower snapshots — [[sync-engine]] |
| `playlist-actions` | The write primitives: search / add / remove / shuffle — [[the-action-layer]] |
| `placements` | Everything a user can do with a scheduled job — [[scheduling-and-the-worker]] |
| `run-placement-jobs` | The minute worker: adds due tracks, removes them safely when time is up |
| `run-scheduled-tasks` | The earlier worker, retired; kept only until its table is dropped |
| `ai-chat` | The tool-use loop and the confirmation gates — [[ai-chat-brain]] |

Shared code lives in `_shared/` (`SPOTIFY_API` at `_shared/spotify.ts:6`), though note
`sync-playlists` predates it and keeps its own inline copy of `refreshSpotifyToken` — a small
duplication worth collapsing whenever that file is next touched.

Deploys are per-function (`supabase functions deploy <name>`), so one function can ship without
redeploying the others.

Related: [[row-level-security]] · [[the-two-write-paths]] · [[sync-engine]] · [[ai-chat-brain]]
