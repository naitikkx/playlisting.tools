# ROADMAP — Playlisting Tools

> The systematic build plan + teaching protocol. Companion to `playlisting-frontend/CLAUDE.md`
> (which describes *what exists*). This file describes *what we build next, in what order, and why*.

---

## ▶ RESUME HERE (current state — updated 2026-12-25)

**Done & deployed:** M0 (backend live) · M1 (live read path) · M2 (add/remove/shuffle/schedule) ·
M3 (Recharts analytics) · M4 Slices 1, 2 (non-streaming) and 3a.

**Built, locally tested, NOT deployed:** the **Scheduler build** (milestone MS below) — placement
jobs, safe removal, security hardening, light/dark design foundation, scheduling UI, Insights.
The repo is now ahead of the live project; the old scheduler (`scheduled_tasks` +
`run-scheduled-tasks`) is what is still running in the cloud.

**NEXT, in this order:**
1. **Deploy MS** (Naitik, from the checklist in `playlisting-frontend/CLAUDE.md` → Development
   Commands), then run the six live tests listed under MS on a throwaway playlist. Everything so
   far was checked against a fake Spotify only, so this is where real behaviour is first seen.
2. **Browser pass** on the real app, signed in: every screen in both themes at 1024 and 1440 px,
   keyboard only through the schedule dialog.
3. **AI chat can schedule** (was M4 Slice 3b's scheduling tools): gated `schedule_placement` and
   `cancel_job` in `ai-chat`, following `gateRemoveTrack`; `ChatBotPanel`'s confirm card runs the
   helpers in `utils/placements.ts`. Deliberately last: the tool must be clean before the AI
   drives it. The read side is already done (`list_scheduled_tasks` reads `placement_jobs`).
4. Then back to the M4 list: the token diet (`resolve` tool), `shuffle_playlist` gate + undo,
   `remove_tracks_batch`.

**Earlier M4 state, unchanged:**
- **M4 Slice 1 ✅** — `ai-chat` edge fn (Groq `llama-3.3-70b-versatile`) + 8 read tools + token
  logging.
- **M4 Slice 2 ◑** — `/api/chat` proxy + `ChatBotPanel` wired & working (non-streaming). TODO: streaming.
- **M4 Slice 3a ✅ (the confirmation gate)** — `remove_track`: model calls it → `ai-chat` verifies
  ownership/track-in-playlist IN CODE and returns a `pending_action` (halts the loop) →
  `ChatBotPanel` shows a Confirm/Cancel card → Confirm runs the real removal via
  `/api/playlist-actions` → `removeTrack` + `bumpDataVersion()`. Also: Groq 429 backoff+retry,
  tool-free wrap-up at MAX_STEPS (8), per-step tool tracing, gate errors split *no-such-id* vs
  *owned-by-someone-else*, `find_track_in_playlists` returns exact ids.
- The free tier's **12k TPM is shared org-wide across ALL users** — still the #1 scale bottleneck.

**How to restart:** read this file + `playlisting-frontend/CLAUDE.md`, then the code for the piece
you're on (`ai-chat/index.ts` is the brain; `ChatBotPanel.tsx` renders the gate card). **Provider is
Groq** (not Gemini/Claude/LangChain) — free tier, `GROQ_API_KEY` secret. **Teaching protocol below
still applies** (Primer → small-slice Build → Recap; user runs live deploys).
**Pre-launch TODO:** retire the legacy `service_role` key (it is in git history). The MS deploy
makes that possible without downtime; the order is in `CLAUDE.md` → Pre-launch security TODO.

**Strategy notes from the 2026-07 discussion (not yet built):**
- **BYO-LLM via MCP = the real cost/scale unlock.** Publishing our tools as a remote MCP server lets
  users drive with *their own* Claude → inference cost + rate limit move to *their* account (100 users
  = 100 rate buckets). Offer it *alongside* in-app chat, not instead (in-app keeps our UX + reaches
  non-Claude users). Natural fit at M6 (Telegram = a 2nd client too). Cheaper cousin: let users paste
  their own API key (keeps our UI, no OAuth build).
- **Language/stack:** backend is Deno/TS edge functions + Postgres (Next.js `/api/*` are just thin
  identity-stamping proxies). Kept TS for one-language simplicity; if the AI grows heavy (Slice 4
  vision, embeddings, LangGraph), graft a **Python service behind the `/api/chat` seam** — same seam
  built for swapping Groq→Claude — rather than rewriting.

---

## How we work (the teaching protocol)

The goal: **you never lose the mental model as the codebase grows.** So every milestone
follows the same loop:

1. **Primer (before writing code).** A short lesson: the concept, *why* it's needed here,
   the moving parts, and a small diagram of how data flows. No code yet.
2. **Build (small steps).** I implement in the smallest reviewable slices. For each slice I
   name the key decision and point to `file:line`. You can stop me at any step.
3. **Recap (after).** What changed, what new capability exists, and what *you* now understand.
   I update this ROADMAP's checkboxes and append a one-line entry to `LEARNING_LOG.md`.
4. **Checkpoint.** Occasionally I ask you to explain a piece back, or I pose one question —
   this is how we catch a shaky mental model early instead of 5 phases later.

**Rules for me:** frontend-first with mocks → wire backend one piece at a time. Never build
two milestones at once. Keep `CLAUDE.md` accurate as the source of truth for *current state*.

**Two interfaces, one set of actions.** Every operation (add/remove/schedule/analyze) is
reachable *manually through the UI* AND *conversationally through the AI*. We build the manual
action layer FIRST, then the AI simply calls those same actions as its "tools." This is why the
milestone order below puts manual operations before the AI.

---

## The dependency chain (why this order)

```
M0 Go Live ──▶ M1 Live Read ──▶ M2 Manual Write ──▶ M4 AI Chat ──▶ M5 Realtime ──▶ M6 Telegram
                                      │
                                      └──▶ M3 Analytics (needs real data + history)
```

- Nothing is "real" until the backend is **deployed** (M0).
- You can't show live data (M1) or act on it (M2) before it exists in Supabase.
- The AI (M4) is a second front-end to M2's actions — so M2 must come first.
- Analytics (M3) needs real churn/follower history accumulating, so it can run in parallel
  with M2 once data flows, but not before M1.
- The Scheduler build (MS) was inserted before the rest of M4 for the same reason M2 came before
  M4: the AI can only schedule once scheduling exists as a clean, safe manual action.

---

## Milestones

### ✅ Done (Phases 1.1 – 2.1)
Auth (Spotify PKCE), DB schema *written*, sync engine *written*, tri-pane UI on mock data.

### ◑ M0 — Go Live (deploy the backend that's already written)
*Concept lesson: what "deploying" a Supabase project actually means — Postgres, RLS, secrets, cron.*
- [x] Deploy `schema.sql` to Supabase (tables, enums, RLS, trigger, indexes)
- [x] Verify auth end-to-end: login → callback → a real row in `profiles` with `spotify_refresh_token`
      (cleared the Spotify `provider_email_needs_verification` gate)
- [x] Deploy migration `002` (sync columns)
- [x] Deploy `sync-playlists` edge function; set `SPOTIFY_CLIENT_ID/SECRET` secrets
- [x] Manually invoke sync once → 96 real tracks synced for "Best Motivational Hindi songs" ✅
- [x] Deploy migration `003` (pg_cron) — automates the 15-min sync
      (verified 2026-07-12: pg_cron + pg_net installed, `sync-playlists-every-15-min` active)
- [x] Confirm pg_cron job registered & active (run-history check at next :15 boundary)
- [ ] **Security (pre-launch):** retire the legacy `service_role` key (pasted in chat + was
      hardcoded in migrations `003` and `004`, so it is in git history). No longer "re-run the
      cron migrations with a fresh key": MS replaces both with migration `010`, which keeps no key
      in SQL. Deactivate the legacy keys only after MS is deployed and verified.
- **Teaches:** the full request path from Spotify → edge function → Postgres → RLS boundaries.
- **Note:** playlist *discovery* was unbuilt at M0 (we hand-seeded one row); it shipped in M1.

### ✅ M1 — Live Read Path (replace every mock with real data) — DONE (except Analytics tab → M3)
*Concept lesson: server components vs client components; where data fetching belongs in App Router.*
- [x] Data-access layer (`utils/supabase/queries.ts`) + typed DB shapes (`types/db.ts`)
- [x] `PlaylistSidebar` ← real `playlists` (browser client + RLS; loading/error/empty + search)
- [x] `ActiveTracklist` ← real `playlist_tracks` + `tracks` (nested embed, sorted by position;
      loading/empty/error; album art + added-date). NOTE: no duration column — `tracks` table
      has no duration; add later via schema + sync capture if wanted.
- [x] `HistoryPanel` ← real `track_history` + `scheduled_tasks` (both sections, per playlist)
- [x] Loading / empty / error states for each panel (sidebar, tracklist, history)
- [x] Shared formatters extracted to `utils/format.ts` (relativeTime / formatCount / formatDate)
- [x] **Playlist discovery / import:** `sync-playlists` gained a per-user `{user_id, discover}`
      mode — imports owned playlists via `GET /me/playlists` (deduped) then syncs each. ✅
      (Imported 39 playlists / 816 tracks.) Monitored playlists still added by link/search later.
- [x] **On-login sync trigger:** callback redirects with `?login=1`; `LoginSyncTrigger` fires a
      one-time discover+sync and refreshes the UI
- [x] **Manual "Sync now" button:** RefreshCw in the sidebar header → `/api/sync` → edge fn;
      spinner + `dataVersion` bump re-fetches all panels
- [x] **Parameterize the sync engine:** per-user `{ user_id, discover }` mode (Slice 1) — the
      `/api/sync` route derives user_id server-side so the client can't spoof it
- **Teaches:** how data flows from Postgres into React, the RLS "you only see your rows"
  guarantee, and the three sync triggers (background cron / manual / on-login).

### ✅ M2 — Manual Write Path (the direct-UI operations) — DONE
*Concept lesson: Server Actions / route handlers, optimistic UI, and writing to two places
(Spotify API + our DB) without them drifting.*
- [x] Spotify write wrapper: `playlist-actions` edge fn + `_shared/spotify.ts`; Spotify-first
      then DB reconcile; `/api/playlist-actions` proxy derives user_id server-side
- [x] Add track — `search` + `add` actions; debounced search popover; appends (position param
      supported in the action for the AI, UI appends for now); reconciles tracks/playlist_tracks/history
- [x] Remove track (single) — WORKING: optimistic UI + rollback, `DELETE /items`
      body `{ items: [{ uri }] }`, inline Remove/Cancel confirm. [ ] batch remove still TODO
- [x] **Shuffle** a playlist for freshness — fetch current items → Fisher-Yates → `PUT /items`
      replace (chunked >100); DB reconcile updates `position` only. VERIFIED: date-added
      survives shuffle + a subsequent sync (2026 replace does not reset added_at). ✅
- [x] Schedule a removal → `scheduleRemoval` inserts a pending `scheduled_tasks` row (RLS-scoped);
      proper `ScheduleModal` dialog (track shown, success confirmation), separate clock/trash hover
      icons; duplicate detection → overwrite existing; cancel/delete a scheduled task from History
- [x] Worker: `run-scheduled-tasks` edge fn finds due pending tasks → executes (Spotify + DB) →
      marks completed/failed; pg_cron `004` runs it every 5 min
- **Teaches:** mutations, keeping cache/DB/Spotify in sync, and idempotent scheduled jobs.
- **Guard:** write actions (add/remove/shuffle/schedule) are only offered for **owned**
  playlists — see the monitored-playlists note below.
- **Superseded by MS:** the `scheduled_tasks` promise + `run-scheduled-tasks` worker are replaced
  by `placement_jobs` + `run-placement-jobs`; shuffle now refuses playlists it cannot rebuild in
  full.

### ✅ M3 — Analytics (real charts) — DONE (historical backfill deferred)
*Concept lesson: turning event history into time-series; snapshot what you can't derive,
derive what you can.*
- [x] Add Recharts (3.9.2)
- [x] `playlist_stats` table (migration `005`) + sync engine snapshots followers daily
- [x] ~~Follower Growth chart~~ REMOVED — Spotify already shows cumulative followers; the
      daily-change chart is the value-add. (Current count still shown in the Followers stat card.)
- [x] ~~Track Count Over Time~~ MERGED into Track Turnover below (level + flow in one chart)
- [x] **Track Age** bar chart — distribution of track age in months ("18 mo → 18 tracks"),
      from `playlist_tracks.added_at`; shows catalog freshness
- [x] **Track Turnover** (ComposedChart) — churn bars (added green / removed red, left axis) +
      total-tracks line (right axis) per month. Merges level + flow into one, from `track_history`.
- [x] **Top Artists** horizontal bars — most-represented artists (splits combined credits)
- [x] **Daily Follower Change** bar chart — day-over-day delta, green up / red down (per-bar Cells)
- [x] **Zoom/pan brush** on time-series charts (appears once >8 points); hover tooltips everywhere
- [x] Stat cards (current + Δ since tracking); loading/empty/error states
- [ ] Historical follower backfill — DEFERRED. Plan: Chartmetric/Songstats API (NOT scraping);
      `playlist_stats` is designed so a backfill is just inserting older-dated rows.
- **Teaches:** derived/aggregate data, and the difference between state (now) and history (over time).

### ◑ M4 — AI Chat (the conversational interface over M2's actions)
*Concept lesson: function-calling — the LLM picks a tool, we run OUR code, it never touches Spotify directly.*

**Decisions (2026-07-14):**
- **Manual tool-use loop, NOT LangChain** — fixed toolset + need tight control for confirm gates.
- **Provider: Groq (free tier, `llama-3.3-70b-versatile`) for now** — no budget, ≤5 users.
  (Switched from Gemini 2026-07-14: the org/college Google account had free tier disabled →
  `limit: 0` on every model.) Architecture is provider-agnostic (loop + guardrails identical);
  swap to `claude-opus-4-8` later behind `/api/chat` when there's revenue. Model is env-driven
  (`GROQ_MODEL` secret). Vision (screenshot feature) will need a multimodal provider later.
- **MCP deferred** — natural fit for M6 (Telegram = 2nd client sharing tools).
- **Token discipline:** tools return *small, computed answers* (DB does filtering + math), never
  raw dumps. Log `token_usage` per user from day one to optimize later with data.

**Tool surface (the AI's toolbox):**
- *Read/query (small computed results):* `list_playlists_overview`, `get_playlist_summary`,
  `get_follower_stats`, `get_playlist_tracks` (paginated), `find_track_in_playlists`,
  `find_tracks_in_playlists` (batch), `list_scheduled_tasks`, `get_track_history`
- *Search:* `search_spotify_tracks`
- *Write (⚠️ = confirmation gate):* `add_track`, `remove_track` ⚠️, `remove_tracks_batch` ⚠️
  (code-capped ≤20), `shuffle_playlist` ⚠️, `undo_shuffle`
- *Scheduling (after MS):* `schedule_placement` ⚠️, `cancel_job` ⚠️ — both run the same
  `placements` actions the UI uses; changing a removal time can follow as a low-risk tool

**Tiered write safety:** catastrophic+irreversible (delete playlist) = *doesn't exist* ·
destructive+auditable (remove) = *confirm + track_history* · destructive+snapshotable (shuffle)
= *confirm + true undo* · low-risk (reschedule/cancel) = *just do it*.

**Shuffle undo:** the `shuffle_playlist` action snapshots the pre-shuffle order into a new
`playlist_shuffle_snapshots` table (one row/playlist, upserted) BEFORE shuffling — so both the
manual button and the AI get undo. `undo_shuffle` restores it (best-effort if membership changed).

**Slices:**
- [x] **Slice 1 — read-only loop:** `ai-chat` edge fn (Groq/Llama) + the 8 read/query tools +
      `token_usage` logging. WORKING — answers real questions from the DB; correctly refuses to
      change anything (read-only by construction). (migration `008_token_usage`)
- [◑] **Slice 2 — chat UI:** `/api/chat` proxy (derives user_id server-side) + `ChatBotPanel`
      wired & working (non-streaming). [ ] streaming + render tool-activity still to add.
- [◑] **Slice 3 — write tools + the CONFIRMATION GATE:** ⚠️ tools return a `pending_action` to the
      UI; user confirms; then the M2 primitive runs.
  - [x] **3a** — gate mechanism proven with `remove_track`: gated tool verifies in code → returns
        `pending_action` → loop halts → Confirm card → runs via M2 `/api/playlist-actions`. Plus
        429 backoff/retry, tool-free wrap-up on step-exhaustion, tracing, granular gate errors,
        and `find_track_in_playlists` returning ids. (No new migration — reused M2.)
  - [ ] **3b (scheduling first)** — gated `schedule_placement` ⚠️ and `cancel_job` ⚠️ on top of the
        MS job model (these replace the planned `schedule_removal` / `execute_task` /
        `reschedule_task` / `cancel_task`, which were designed for the old `scheduled_tasks`).
        Read side done in MS. Then: gate `shuffle_playlist` + `playlist_shuffle_snapshots` table +
        `undo_shuffle`; `remove_tracks_batch` (cap ≤20).
  - [ ] **Token diet (do first):** a `resolve` tool (name → `{playlist_id, track_ids}`, SQL fuzzy
        match, user-scoped) to cut a removal from ~3–4 Groq calls to ~2. The 12k-TPM free-tier limit
        is **shared org-wide across all users** — this is the top scale bottleneck, not our code.
- [ ] **Slice 4 — stream-goal vision:** upload Spotify-for-Artists screenshot → Gemini vision
      extracts streams + rate → projects days-to-goal (transparent math) → proposes `schedule_removal`.
- **Guardrails live in CODE, not the prompt.** Model output = untrusted input. System prompt is
  guidance only. Identity/RLS scoping means the AI only ever touches the logged-in user's data.
- **Teaches:** how an LLM safely drives real operations via a fixed tool surface — and how to keep
  it cheap (answers not data) and safe (confirm gates, tiered write safety, guardrails-in-code).

### ◐ MS — Scheduler build (spec parity) — BUILT, NOT DEPLOYED
*Concept lesson: a job as a state machine; why "look, act, look again" beats trusting an API's
200; identity from a verified credential instead of a parameter.*

Source: `docs/raw/playlist-scheduler-core-functionalities.md` (10 sections; before this build we
covered none in full, 7 in part, 3 not at all) and the reference app in
`docs/raw/playlist-time-capsule/` (behaviour reference only). Decisions: browser reads through
RLS, every write on the server; phased with one deploy checkpoint; the AI schedules last.

- [x] **Phase 1 — security + scheduler backend** (built): `placement_jobs` + claim RPCs (migration
      `009`), `placements` and `run-placement-jobs` functions, safe removal, `requireUser` /
      `requireCron` in every function, cron via Vault (migration `010`), browser write policies
      dropped, collaborative playlists imported, `item ?? track`.
- [x] **Phase 2 — design foundation + shell** (built): tokens, light/dark, `components/ui/`,
      header with Log out, `/dashboard` behind the auth guard.
- [x] **Phase 3 — scheduling UI** (built): "Schedule a track" dialog, Schedules tab, Remove later.
- [x] **Phase 4 — Insights** (built): table + tiles + charts with corrected maths, spike alerts.
- [ ] **Deploy** (Naitik) — checklist in `CLAUDE.md`. Removals pause between `009` and `010`.
- [ ] **Live tests on a throwaway playlist:** (1) now / top / stay 3 minutes → Scheduled → In
      playlist → Removed; (2) position 999 on a short playlist lands at the end; (3) add a second
      copy by hand before removal → Duplicate found, playlist untouched; (4) delete the track by
      hand → Not found; (5) Undo within 30 s, Cancel a scheduled job, Cancel an in-playlist job
      (removes at once); (6) worker without the cron secret → 401, someone else's job id → 403.
- [ ] **Browser pass**, both themes, keyboard only.
- [ ] **Phase 5 — AI chat can schedule** → tracked as M4 Slice 3b above.
- **Deliberate differences from the spec:** followers are read on every sync (not once at 06:00
  UTC), so the UI shows the real last reading time and the spike rule also judges the last
  completed day; a removal-only job ("Remove later") exists alongside placements; Cancel on a
  removal-only job only drops the job; Clear finished keeps "needs attention" jobs unless ticked;
  single jobs can be dismissed.
- **Teaches:** state machines with claims (`FOR UPDATE SKIP LOCKED`), idempotence by design
  (never retry an add, always retry a removal), and defence in depth (gateway check + function
  check + RLS).

**Known follow-ups from MS (none block the deploy):**
- **Shuffle can still lose tracks** on a playlist over 100 tracks if an append batch fails after
  the replace, or if someone adds a track between our read and the replace. Fix: save the old
  order first (`playlist_shuffle_snapshots`, already planned for undo) or reorder in place.
- **Store artists as an array** at sync time (+ backfill). Top Artists splits a joined string on
  commas, so "Tyler, The Creator" counts as two; the chart says so in a caption.
- **The Spotify refresh token is readable by its own user** through the `profiles` SELECT policy.
  Move it to a table the browser cannot read, or revoke column access.
- **Delete `run-scheduled-tasks` and drop `scheduled_tasks`** once the migrated jobs have settled.
- **A collaborative playlist shared by two of our users** belongs to whoever imported it first;
  the other does not see it. Needs a membership table to fix.
- **Session length (30 days in the spec)** is a Supabase Auth dashboard setting, not code.
- A playlist made only of local files reports a sync error on every run (harmless, by design of
  the "unreadable is not empty" guard).
- The backend check harness (Deno + Postgres + fake Spotify) lives outside the repo; bring it in
  if we want CI.

### ☐ M5 — Realtime Sync
*Concept lesson: WebSocket subscriptions; optimistic UI vs authoritative server events.*
- [ ] Supabase Realtime subscriptions on the relevant tables
- [ ] UI reconciles when the sync engine or another client changes data
- **Teaches:** push vs poll, and multi-client consistency.

### ☐ M6 — Telegram Bot
*Concept lesson: a second client on the same backend; linking a Telegram user to a profile.*
- [ ] Bot API integration + account linking
- [ ] Same command surface as the web app, synced via DB/Realtime
- **Teaches:** why a clean action layer (M2) makes a new channel cheap to add.

---

## Product model notes (requirements not yet in the schema)

- **Owned vs. monitored playlists.** A curator has two kinds of playlists in the app:
  their **own** (can add/remove/shuffle/schedule) and ones they only **monitor** — someone
  else's playlist they paste a link to or search for, to track its churn history for marketing.
  They cannot edit a monitored playlist (Spotify blocks it, and our UI must hide write actions).
  *Current `schema.sql` only models owned playlists.* We'll add this via a later migration
  (e.g. an `is_owned BOOLEAN` / `role` column on `playlists`) right before M1/M2 — NOT in M0.
- **Shuffle for freshness** is a first-class M2 write action (reorder a playlist's items).
- **Two curator billing models.** Placements are sold either **time-basis** ("30 days on the
  playlist" — served by scheduled removals) OR **streams-basis** ("keep it until it hits 10k
  streams"). The streams-basis flow needs the AI screenshot→projection feature below (M4).
- **Playlist discovery covers owned and collaborative playlists.** `discoverPlaylists` in
  `sync-playlists/index.ts` imports them from `GET /me/playlists` (collaborative ones since MS).
  **Monitored** playlists (someone else's, pasted by link) are still unbuilt: nothing inserts
  them, and the sync engine only refreshes rows already in `playlists`.

## UI polish / personalization backlog (additive — do after the read path works)

These are *additive* features (they don't shape architecture, nothing depends on them), so
they're deliberately deferred to a dedicated polish pass after M1's read path is functional.

- **Pin playlists** — pin favourites to the top of the sidebar. Likely `playlists.is_pinned`
  boolean (migration) + toggle on the row; sort pinned-first in `fetchPlaylists()`.
- **Hide playlists** — hide clutter from the sidebar. `playlists.is_hidden` boolean; filter out
  in `fetchPlaylists()` with a "show hidden" escape hatch.
- (Add further small UI/UX niceties here as they come up.)

## Scaling notes (not now — but know the ceilings)

- **Sync throughput.** `sync-playlists` processes `BATCH_SIZE=20` stalest playlists per 15-min run
  → ~1,920 playlist-syncs/day. Under that, every playlist gets a daily follower snapshot. Past it,
  daily coverage slips. Levers in order: raise `BATCH_SIZE`/cron frequency → then you hit Spotify
  **rate limits** + edge-function **time budget** → then need a job queue + Spotify **quota
  extension** + activity-based scheduling. Don't build until measured (thousands of curators).
- **Snapshots spread across the day by design** (rotation), so no thundering herd. Capture
  time-of-day therefore jitters — fine, because follower velocity is low (~0.4/hr → a few
  followers of noise). We store `captured_on` (date, the chart key) + `captured_at` (exact
  reading time, migration `006`) so the jitter is auditable and normalizable later if ever needed.
  A fixed-time snapshot job (consistent but thundering-herd) is deferred until precision matters.
- **`track_history` grows unbounded** — add a retention/rollup policy before it eats the 500 MB
  free-tier DB (the derived track-count chart also reads it).
- **Provenance fix (migration `007`).** The import logged all existing tracks as "added" at
  import time; engine now logs adds with Spotify's real `added_at`, and `007` backfilled existing
  rows from `playlist_tracks.added_at`. History pane + Turnover chart now reflect true dates.

## Glossary (grows as we go)
- **RLS** — Row-Level Security: Postgres rules so each curator only sees their own rows.
- **Placement job** — one row in `placement_jobs`: add a track, keep it, remove it safely.
- **Safe removal** — count the copies first; delete only when there is exactly one; read again.
- **Vault** — Supabase's encrypted secret store inside Postgres; our cron jobs read from it.
- **Edge Function** — Deno serverless code running close to the DB (our sync engine, later the AI).
- **pg_cron** — a scheduler living inside Postgres; triggers functions on an interval.
- **Snapshot ID** — Spotify's version tag for a playlist; lets us skip unchanged playlists.
- **PKCE** — the OAuth flow variant we use for Spotify login (no client secret in the browser).
