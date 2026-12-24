# CLAUDE.md — Playlisting Tools

> **One-liner**: A Command Center for Spotify playlist curators — manage playlists, analyze growth, and schedule song operations, either directly through the UI or via conversational AI (Web UI + Telegram bot/Discord bot).

---

## 🧠 Project Vision

An omnichannel platform where a Spotify curator can:
- **Manage** playlists (add/remove tracks, batch operations)
- **Analyze** growth (follower trends, track churn, age distribution)
- **Schedule** placements: add a track at a chosen time and position, keep it for a set
  time, then remove it safely (or just "remove this in 30 days")
- **Sync** across a Web UI and a Telegram bot in real-time

Every operation can be performed **two ways**: directly/manually through the UI (buttons, forms, track tables) _or_ conversationally via the AI bot. The AI is an additional interface layered on top of the same actions — not the only path to them.

---

## 🏗️ Architecture

```
playlisting.tools/
├── playlisting-frontend/     # Next.js 16 App Router (React 19)
├── playlisting-backend/      # Supabase: schema, migrations, edge functions
└── docs/                     # Obsidian vault — concepts, decisions, mechanisms
```

> **Three docs, three jobs — don't mix them.** This file = **what exists now**.
> `../ROADMAP.md` = **what's next and why in that order**. `../docs/` = **why it's built this
> way and what the ideas mean** (start at `docs/index.md`; conventions in `docs/CLAUDE.md`).

### Tech Stack

| Layer             | Technology                                         |
| ----------------- | -------------------------------------------------- |
| **Frontend**      | Next.js 16 (App Router), React 19, TypeScript      |
| **Styling**       | TailwindCSS v4, `lucide-react` icons               |
| **State**         | Zustand v5 (global UI state)                       |
| **Layout**        | `react-resizable-panels` v4 (IDE-like tri-pane)    |
| **Charts**        | Recharts 3.x (Insights tab)                        |
| **Database**      | Supabase (PostgreSQL), Row-Level Security           |
| **Auth**          | Supabase Auth (Spotify OAuth, PKCE flow)           |
| **Backend Logic** | Supabase Edge Functions (Deno)                     |
| **Realtime**      | Supabase Realtime (WebSockets) _(planned M5)_      |
| **Scheduling**    | `pg_cron` + `pg_net` inside Supabase Postgres; secrets read from Supabase Vault |
| **Tests**         | Vitest 4 (`npm test`) — pure rule files only, no browser or network |
| **AI**            | **Groq** (`llama-3.3-70b-versatile`) manual tool-use loop — NOT LangChain. Read tools live; first write (`remove_track`) live behind a **confirmation gate** (3a); scheduling writes not built yet. Provider-agnostic behind `/api/chat`; swap to Claude later. |
| **Bot**           | Telegram Bot API _(planned M6)_                    |

---

## 📁 File Map

> ⚠️ Everything marked **[S]** belongs to the **Scheduler build** (see Implementation Status):
> it is in the repo and locally tested, but **not deployed yet**.

### Frontend (`playlisting-frontend/`)

```
app/
├── page.tsx                    # Root → redirects to /dashboard
├── layout.tsx                  # Root layout: Geist fonts, pre-paint theme script, ToastProvider
├── globals.css                 # Tailwind v4 + the design tokens (dark + light) [S]
├── login/page.tsx              # "Sign in with Spotify" (4 scopes, incl. playlist-read-collaborative)
├── auth/callback/route.ts      # PKCE code exchange + token capture → /dashboard?login=1
├── dashboard/page.tsx          # Header (Schedule a track · theme · avatar) + tri-pane layout
└── api/                        # Thin proxies: check the session, forward the user's JWT
    ├── sync/route.ts           # POST → sync-playlists
    ├── playlist-actions/route.ts  # POST → playlist-actions (search/add/remove/shuffle)
    ├── placements/route.ts     # POST → placements (all scheduler + spike-setting writes) [S]
    ├── notes/route.ts          # POST → notes (create / update / delete a curator note)
    └── chat/route.ts           # POST → ai-chat [M4]

components/
├── PlaylistSidebar.tsx         # Left pane — playlists + search + "Sync now" + spike flag
├── ActiveTracklist.tsx         # Middle "Tracks" tab — add/remove/shuffle; clock = Remove later
├── AddTrackSearch.tsx          # "＋ Add tracks" popover (uses TrackSearch)
├── TrackPicker.tsx             # Paste a link or search by name (combobox) [S]
├── SchedulePlacementDialog.tsx # "Schedule a track": track → playlists → when/how long [S]
├── PlacementFields.tsx         # The Position · Stay for · Add row of that dialog [S]
├── ScheduleModal.tsx           # "Remove later": creates a removal-only job [S]
├── RemovalTimeDialog.tsx       # Date form shared by Remove later + Change removal time [S]
├── SchedulesPanel.tsx          # Middle "Schedules" tab — jobs in 3 groups + actions [S]
├── schedules/                  # useJobs (load + 30 s refresh), JobRow, ClearFinishedDialog [S]
├── InsightsPanel.tsx           # Middle "Insights" tab (was AnalyticsPanel) [S]
├── insights/                   # InsightsTable, PlaylistStats, PlaylistCharts, AlertSettingsDialog,
│                               #   SpikeIndicators, SignedNumber, LoadError [S]
├── HistoryPanel.tsx            # Middle "History" tab — add/remove churn log
├── ChatBotPanel.tsx            # Right pane — AI chat. SWITCHED OFF: `AI_ASSISTANT_ENABLED`
│                               #   in app/dashboard/page.tsx (nothing deleted)
├── NotesPanel.tsx              # Bottom pane — real, saved sticky notes (inline edit, autosave)
├── notes/                      # NoteCard + notesStore (the notes and their save queue)
├── Brand.tsx                   # BrandMark (logo disc) + PoweredBy ("Powered by Daily Dosa Music")
├── ThemeToggle.tsx · UserMenu.tsx   # Header: theme switch, avatar menu with Log out [S]
├── LoginSyncTrigger.tsx        # Invisible: one-time sync after a fresh login (?login=1)
└── ui/                         # Primitives: Dialog, Toast, StatusBadge, SegmentedControl, Menu [S]

stores/
├── uiStore.ts                  # activePlaylistId, activeMiddleTab, isBottomPanelOpen, dataVersion,
│                               #   theme + setTheme, isScheduleDialogOpen (+ open/close)
│                               #   (the Insights tab's id is still "analytics")
└── insightsStore.ts            # useInsights(): follower insights for all playlists, fetched once [S]

types/
└── db.ts                       # Typed DB row shapes (Playlist, Track, PlaylistDetail, etc.)

utils/
├── placements.ts               # Job types + button rules + fetchJobs + every scheduler write [S]
├── notes.ts · noteDraft.ts     # Curator notes: reads + writes via /api/notes · pure draft rules
├── jobDisplay.ts               # Pure: wording, grouping and dates for the ten job statuses [S]
├── scheduleForm.ts             # Pure: validation, summary sentence, request body of the dialog [S]
├── insights.ts                 # Pure: follower averages, growth, spike rule [S]
├── chartData.ts                # Pure: the points each Insights chart draws [S]
├── paging.ts                   # fetchAllRows — pages past PostgREST's 1,000-row cap [S]
├── insightsFormat.ts · insightsActions.ts   # UTC date labels · saveSpikeThresholds [S]
├── theme.ts                    # data-theme helpers + the pre-paint script [S]
├── format.ts                   # relativeTime / formatCount / formatDate
├── sync.ts                     # syncNow(discover) → /api/sync
├── actions.ts                  # searchTracksPage (10 per batch, scroll to load) / searchTracks /
│                               #   addTrack / removeTrack / shufflePlaylist
└── supabase/
    ├── client.ts · server.ts · middleware.ts   # Browser / server / middleware clients
    ├── queries.ts              # Reads: playlists, playlist detail, track history
    └── insightQueries.ts       # Reads behind Insights (all paged) [S]

tests/                          # Vitest: placement-logic, scheduleForm, job-display, insights,
                                #   chartData. placement-logic.test.ts imports the BACKEND rule file.
vitest.config.mts               # `@/` alias + {tests,utils}/**/*.test.ts
middleware.ts                   # Auth guard on everything except /login and /auth/*
```

### Backend (`playlisting-backend/supabase/`)

```
schema.sql                      # Base schema: 6 tables, 3 enums, RLS, triggers, indexes
config.toml                     # Per-function verify_jwt ONLY. Never `supabase config push`. [S]

migrations/  (run manually in the Supabase SQL Editor, in order)
├── 002_add_sync_columns.sql        # snapshot_id (playlists), spotify_refresh_token (profiles)
├── 003_setup_pg_cron.sql           # (superseded by 010; key replaced with a placeholder)
├── 004_schedule_worker_cron.sql    # (superseded by 010; key replaced with a placeholder)
├── 005_playlist_stats.sql          # daily follower snapshots table
├── 006_playlist_stats_captured_at.sql  # + captured_at (exact reading time)
├── 007_backfill_history_acted_at.sql   # track_history "added" events → real added_at
├── 008_token_usage.sql             # per-user LLM token accounting [M4]
├── 009_placement_jobs.sql          # placement_jobs + claim RPCs, new columns, copies old
│                                   #   scheduled_tasks rows, drops browser write policies [S]
├── 010_cron_with_vault.sql         # cron jobs that read URL + secret from Vault [S]
└── 011_curator_notes.sql           # curator_notes table (browser read-only)

functions/
├── _shared/auth.ts             # requireUser (JWT) · requireCron (x-cron-secret) · createAdminClient [S]
├── _shared/spotify.ts          # Token refresh, spotifyRequest (never throws), entryTrack
├── _shared/placement-logic.ts  # Pure scheduling rules; also imported by the frontend tests [S]
├── _shared/safe-remove.ts      # Count copies → delete only if exactly one → verify [S]
├── _shared/jobs.ts             # PlacementJob type, settleJob, runRemoval [S]
├── _shared/reconcile.ts        # recordAdd / recordRemove (the "DB second" half) [S]
├── placements/index.ts         # User actions on jobs (see header comment for the full API) [S]
├── notes/index.ts              # Curator notes: create / update / delete (max 100)
├── run-placement-jobs/index.ts # Worker, every minute: recover stuck → due adds → due removals [S]
├── sync-playlists/index.ts     # Sync engine. Cron secret = sweep stalest batch; user JWT =
│                               #   that user's playlists ({discover} imports first).
│                               #   Imports owned + collaborative. Snapshots followers each run.
├── playlist-actions/index.ts   # search / add / remove / shuffle (Spotify-first → DB)
├── run-scheduled-tasks/index.ts # RETIRED (kept until scheduled_tasks is dropped)
└── ai-chat/index.ts            # [M4] Groq tool-use loop + 8 READ tools + 1 GATED write tool
                                #   (remove_track). Job reads come from placement_jobs.
                                #   Body: {messages}. Identity from the JWT.
```

**M0–M3 deployed & live. M4 in progress. Scheduler build: built, not deployed** (see below and
`../ROADMAP.md`).

---

## 🗄️ Database Schema

9 tables with full RLS (6 in `schema.sql` + 3 added by migrations):

| Table              | Purpose                                                |
| ------------------ | ------------------------------------------------------ |
| `profiles`         | Extends `auth.users` — curator metadata, Spotify tokens; + `spike_multiplier` (5), `spike_min_followers` (100) [009] |
| `playlists`        | Cached Spotify playlists (PK = Spotify playlist ID); `snapshot_id`; + `is_collaborative` [009] |
| `tracks`           | Cached Spotify track metadata (shared, no user_id)     |
| `playlist_tracks`  | Junction: which tracks are in which playlists (+ position, added_at) |
| `track_history`    | Churn log: every add/remove with `acted_at`            |
| `placement_jobs`   | **[009]** One row per track per playlist through its whole life: add at a time and position, stay, safe removal. `kind` = `placement` \| `removal` |
| `scheduled_tasks`  | **Retired by 009** (rows copied to `placement_jobs`, `migrated_at` set). Table stays until a later cleanup migration |
| `playlist_stats`   | Daily follower snapshots (migration `005/006`) — Insights |
| `curator_notes`    | **[011]** The user's own sticky notes (title, body, color). Browser read-only; writes via the `notes` function |
| `token_usage`      | Per-user LLM token spend (migration `008`) — M4         |

**`placement_jobs.status`** (TEXT + CHECK): `scheduled → adding → in_playlist → removing → removed`,
or an early end: `cancelled`, `failed`, `not_found`, `removal_blocked`, `duplicate_found`.
`position` is 0-based (0 = top). RPCs `claim_due_adds` / `claim_due_removals` (service role only)
hand each due job to exactly one worker run (`FOR UPDATE SKIP LOCKED`).

**Browser access after 009:** SELECT on the user's own rows everywhere; the only browser write
left is the profile UPDATE the login callback needs. All other writes go through edge functions.

**Planned (M4 Slice 3):** `playlist_shuffle_snapshots` — pre-shuffle track order for `undo_shuffle`.

**Key relationships**: `profiles → playlists → playlist_tracks ← tracks`,
`profiles → {track_history, placement_jobs, token_usage}`, `playlists → playlist_stats`

---

## ✅ Implementation Status

> Build now tracked as milestones **M0–M6** in `../ROADMAP.md` (with a teaching log per slice).
> M0–M4 below were **deployed and working against real Spotify data**. The repo has since moved
> ahead of the live project: see **Scheduler build** further down. Until that is deployed, the
> code in this repo (which reads `placement_jobs` and sends no `user_id`) does not match the
> functions and tables that are live.

### ✅ M0 — Go Live (backend deployed)
- [x] Schema + migrations `002`/`003` run on Supabase; auth verified end-to-end
- [x] `sync-playlists` Edge Function deployed; Spotify secrets set
- [x] `pg_cron` live — sync every 15 min; verified via `cron.job_run_details`

### ✅ M1 — Live Read Path (mocks → real data)
- [x] Data-access layer (`utils/supabase/queries.ts`) + typed shapes (`types/db.ts`)
- [x] `PlaylistSidebar`, `ActiveTracklist`, `HistoryPanel` all on real data (loading/error/empty)
- [x] **Playlist discovery/import** — `sync-playlists` gained a per-user `{discover}` mode
- [x] **3 sync triggers**: 15-min cron · "Sync now" button (⟳) · on-login auto-sync

### ✅ M2 — Manual Write Path (direct-UI operations)
- [x] `playlist-actions` edge fn + `/api/playlist-actions` proxy (identity decided server-side)
- [x] **Add** (Spotify search popover) · **Remove** (optimistic + rollback) · **Shuffle**
      (Fisher-Yates replace, keeps `added_at`) · **Schedule removal** (modal, dup-detect, cancel)
- [x] Scheduler worker `run-scheduled-tasks` + pg_cron `004` (every 5 min) — this is what is
      **live today**; the Scheduler build below replaces it once deployed

### ✅ M3 — Analytics (real Recharts)
- [x] `playlist_stats` daily follower snapshots (migrations `005/006`) captured by sync engine
- [x] Analytics tab: **Daily Follower Change** · **Track Age** · **Track Turnover** · **Top Artists**
      (rebuilt as the Insights tab in the Scheduler build; chart maths now in `utils/chartData.ts`)
- [x] Data-provenance fix: migration `007` backfilled `track_history.acted_at` from real added_at

### ◑ M4 — AI Chat (IN PROGRESS — resume here)
- [x] **Slice 1** — `ai-chat` edge fn (Groq `llama-3.3-70b-versatile`) + 8 READ tools +
      `token_usage` logging (migration `008`). WORKING: answers real questions.
- [◑] **Slice 2** — `/api/chat` proxy + `ChatBotPanel` wired & working (non-streaming).
      TODO: streaming + render tool activity.
- [◑] **Slice 3 — write tools + CONFIRMATION GATE:**
  - [x] **3a** — gate proven with `remove_track`: gated tool verifies (ownership + track-in-playlist)
        IN CODE, returns a `pending_action` that halts the loop; `ChatBotPanel` shows a Confirm/Cancel
        card; Confirm runs the real removal via the existing M2 path (`/api/playlist-actions` →
        `removeTrack`) + `bumpDataVersion()`. Also: Groq 429 backoff/retry, tool-free wrap-up on
        step-exhaustion (MAX_STEPS=8), per-step tool tracing, granular gate errors (no-such-id vs
        not-owned), `find_track_in_playlists` returns `track_id`+`playlist_id`.
  - [ ] **3b** — gate `shuffle_playlist` (+ `playlist_shuffle_snapshots` table + `undo_shuffle`),
        `remove_tracks_batch` (≤20), scheduling tools. **Do the token diet first** (a `resolve` tool:
        name → ids in one call) — the 12k-TPM Groq free tier is **shared org-wide across all users**.
- [ ] **Slice 4** — stream-goal vision (screenshot → days-to-goal → propose schedule).
- **Full M4 tool spec + slice detail + strategy notes (BYO-LLM via MCP, Python-service seam) are in
  `../ROADMAP.md` → M4 / RESUME HERE.**

### ◐ Scheduler build — DEPLOYED 2026-12-25, **live tests not run yet**

Brings the app up to `docs/raw/playlist-scheduler-core-functionalities.md`.
- **Live:** migrations 009 + 010, the six functions, both cron jobs (the worker answers 200 to the
  timer), sign-in with the rotated Spotify app, sync. Reads checked in the browser on real data.
- **Not yet proven on real Spotify:** a scheduled add and a safe removal. The six live tests in
  `../ROADMAP.md` are still to run.
- **Also live (same day):** migration `011` + the `notes` function (curator notes: create, reload,
  delete checked in the browser) and `playlist-actions` with search paging (checked to offset 990).
- **Still to do for launch:** deactivate the legacy API keys; host the frontend.

- **Backend + security** — `placement_jobs` (009), `placements` + `run-placement-jobs` functions,
  safe removal, identity from the JWT in every function, cron secret + Vault (010), browser
  writes revoked, collaborative playlists imported, Spotify `item ?? track`, shuffle refuses
  instead of dropping entries, sync never records an invented follower count.
- **Design foundation** — semantic color tokens, light + dark theme (no flash), `components/ui/`
  primitives, header with theme toggle + avatar menu + Log out, `/dashboard` requires sign-in.
- **Scheduling UI** — "Schedule a track" dialog (link or search → playlists → position / stay /
  add time, shared or per playlist, 30-second Undo); Schedules tab (Needs attention · Active ·
  Finished; one action per row; Dismiss; Clear finished; 30 s refresh); "Remove later" from a
  track row.
- **Insights** — All playlists table + This playlist tiles and charts, spike alerts (banner,
  table flag, sidebar flag, tab dot), editable thresholds, all chart queries paged.
- **AI chat** — read tools now read `placement_jobs` (`list_scheduled_tasks` keeps its name).
  It still cannot schedule, change or cancel jobs.
- **Checks:** `npx tsc --noEmit`, `npm run lint`, `npm test` (179 tests, 5 files). The edge
  functions and migrations were checked in a throwaway local harness (Deno + Postgres + a fake
  Spotify) that is **not in the repo**.

### Not yet built:
- [ ] **AI chat can schedule** — gated `schedule_placement` / `cancel_job` tools (next step)
- [ ] **M5** — Realtime sync (Supabase Realtime → `bumpDataVersion()`)
- [ ] **M6** — Telegram bot (second client on the same action layer; likely where MCP enters)

### 🔒 Pre-launch security TODO
- [ ] The legacy `service_role` key is in git history (it was hardcoded in migrations `003`/`004`;
      those files now hold a placeholder). Retiring it, in order: (1) make sure a new secret key
      named `default` exists (Settings → API Keys) and `.env.local` uses the `sb_publishable_…`
      key; (2) deploy the Scheduler build, so functions use `SUPABASE_SECRET_KEYS` and cron uses
      the Vault secret; (3) confirm sync and the worker run; (4) only then deactivate the legacy
      API keys and rotate to JWT signing keys. Deactivating first stops the live cron jobs.
- [ ] `docs/raw/playlist-time-capsule/.env` is not git-ignored and the repo has no root
      `.gitignore` — add one before any `git add docs`.

---

## ⚠️ Critical Conventions

### Monorepo structure
- **Frontend files → `playlisting-frontend/`**
- **Backend files → `playlisting-backend/`**
- Never mix them.

### API versions
- Use **Spotify Web API (Feb 2026 spec)**: `/playlists/{id}/items` NOT `/playlists/{id}/tracks`.
  Verified write bodies for `/items`:
  - **Add** — `POST` `{ uris: ["spotify:track:ID"], position? }`
  - **Remove** — `DELETE` `{ items: [{ uri: "spotify:track:ID" }] }` (note: `items`, not `tracks`)
  - **Reorder/replace** — `PUT` `{ uris: [...] }` (replace) or `{ range_start, insert_before, ... }` (reorder)
  - **Search** — `GET /search?q=…&type=track&limit=10&offset=N` (limit max 10, offset+limit ≤ 1000).
    Page until a batch is short: Spotify's `total` and `next` are both unreliable (seen live).
- Use **`@supabase/ssr`** for auth in App Router — no `localStorage`
- Use **`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`** (not `ANON_KEY`) — Supabase renamed this

### Data & write patterns (the spine of the app)
- **Reads → browser client + RLS.** Components fetch via `utils/supabase/queries.ts`,
  `insightQueries.ts` and `fetchJobs` in `utils/placements.ts` with the user's session; RLS scopes
  to their own rows. Never hand-filter by `user_id`. Anything that can exceed 1,000 rows must go
  through `fetchAllRows` (`utils/paging.ts`) — PostgREST cuts silently.
- **Every write → server-side.** browser → Next `/api/*` route (checks the session, forwards the
  user's access token) → edge function → Spotify and/or DB. After migration 009 the browser has
  no write policy left except its own profile row.
- **Identity comes from a verified credential, never from the body.** Every edge function calls
  `requireUser(req)` (verifies the JWT) or `requireCron(req)` (`x-cron-secret` vs `CRON_SECRET`)
  from `_shared/auth.ts`. A `user_id` in a request body is ignored. Functions use a key that
  bypasses RLS, so each one filters by the verified user id and checks ownership itself.
- **No keys in SQL.** Cron jobs read the project URL and cron secret from Supabase Vault at run
  time (migration `010`).
- **Spotify-first, DB-second.** Every mutation writes Spotify (source of truth), then reconciles
  our DB (`_shared/reconcile.ts`). If the DB step misses, `sync-playlists` fixes it later.
- **Read playlist entries as `item ?? track`** (`entryTrack` in `_shared/spotify.ts`) and ask for
  both in `fields`. "Couldn't read it" must never look like "it is empty": sync and shuffle refuse
  rather than delete.
- **Optimistic UI + rollback** for user-facing mutations (see `ActiveTracklist` remove).
- **`dataVersion`** in `uiStore` is the global "data changed → refetch" signal: bump it after a
  sync/write and every panel's fetch effect re-runs. A refresh must replace data in place (no
  skeleton flash, no closing dialogs).
- **The action layer = the AI's toolbox.** `searchTracks / addTrack / removeTrack /
  shufflePlaylist` (`utils/actions.ts`) and the job helpers in `utils/placements.ts`
  (`createPlacements`, `createRemoval`, `undoJob`, `cancelJob`, `markJobRemoved`,
  `setJobRemoveAt`, `dismissJob`, `clearFinishedJobs`) are parameterized, UI-agnostic primitives.

### Scheduling (the job model)
- **A job is a promise; the worker keeps it.** Creating a job changes no playlist.
  `run-placement-jobs` (every minute) adds due tracks, then removes tracks whose time is up.
  The one exception: Cancel on a track already in the playlist removes it straight away.
- **"Now" means 30 seconds from now** — that gap is the Undo window (`NOW_DELAY_MS`).
- **Adds are never retried; removals are.** A failed or interrupted add ends as `failed` (a retry
  could add a second copy). A removal that hits a Spotify error goes back to `in_playlist` and is
  tried again next run.
- **Safe removal** (`_shared/safe-remove.ts`): count the copies in one playlist version → 0 =
  `not_found`, 2+ = `duplicate_found` (playlist untouched), exactly 1 = delete, then read again to
  confirm. `snapshot_id` is sent but is not a guard: Spotify merges rather than refuses.
- **Rules live once, in pure files.** `_shared/placement-logic.ts` (server) decides what is
  valid and which button works when; `utils/placements.ts` mirrors the button rules for display
  only. The server re-checks everything and answers 409 when a job has moved on.
- **Times cross the wire with a time zone** (ISO with offset); the server refuses a bare time.
  Follower readings and chart buckets are UTC calendar days.

### AI / tool-use (M4)
- **Manual tool-use loop over Groq** (OpenAI-compatible: `api.groq.com/openai/v1/chat/completions`,
  `tools:[{type:"function",function:{...}}]`, response `choices[0].message.tool_calls` with
  JSON-string `arguments`, tool results as `{role:"tool", tool_call_id, content}`). Provider-agnostic
  behind `/api/chat` — swapping providers touches only `ai-chat/index.ts`'s `callGroq` + declaration
  format. (We started on Gemini; college Google account had free tier disabled → `limit:0`.)
- **Tools return small, COMPUTED results** (the DB does filtering + math) — never raw table dumps.
  This is the token-cost lever. Each tool is scoped by `user_id` (service role bypasses RLS, so tools
  filter explicitly). See the 8 read tools in `ai-chat/index.ts`. Job questions are answered from
  `placement_jobs` (`list_scheduled_tasks`, capped at 50 rows, errors cut to 200 characters); a
  failed read returns an error, never an empty list the model would read as "none".
- **Guardrails live in CODE, not the prompt** (model output = untrusted): (1) narrow typed tools —
  no "remove all"; (2) human-confirm gate for destructive/bulk — **LIVE for `remove_track` (3a)**:
  the gated tool never executes, it verifies in code + returns a `pending_action`; the loop halts;
  Confirm runs the real M2 primitive; (3) per-tool caps; (4) RLS/identity scoping; (5) audit via
  `track_history`. Tiered write safety: delete-playlist = doesn't exist · remove = confirm+audit ·
  shuffle = confirm+undo · reschedule = just do it.
- **Rate limits are the #1 scale wall, not our code.** Groq free tier = **12k TPM shared org-wide
  across ALL users** (not per-user). `callGroq` has 429 backoff/retry (respects `retry-after`); the
  loop wraps up tool-free at MAX_STEPS=8. Real fix = the token diet (`resolve` tool, fewer calls/turn)
  and/or BYO-LLM via MCP (each user's own Claude = their own rate bucket). See ROADMAP RESUME HERE.
- **Model is env-driven:** `GROQ_MODEL` secret (default `llama-3.3-70b-versatile`) — swap w/o redeploy.

### react-resizable-panels v4 (BREAKING CHANGES from v3)
- `PanelGroup` → `Group`
- `PanelResizeHandle` → `Separator`
- `direction` prop → `orientation` prop
- `autoSaveId` prop → use `useDefaultLayout` hook with `id`
- Numeric `defaultSize={20}` means **20 pixels**, NOT 20%. Use string `defaultSize="20"` for percentages.

### Next.js 16
- `middleware.ts` convention is deprecated → use `proxy` (we still use middleware for now)
- Always read `node_modules/next/dist/docs/` before using unfamiliar Next.js APIs

### Auth flow
```
/login → Supabase signInWithOAuth (Spotify, PKCE)
  → Spotify consent screen
  → /auth/callback (exchanges code, captures refresh_token → profiles table)
  → /dashboard
```

### Styling
- **Semantic token classes only** (`bg-surface`, `text-muted`, `border-border`, `bg-accent/10`…).
  No `zinc-*`/`gray-*` palette classes and no hex values in components; add a token in
  `app/globals.css` if one is missing. Recharts props take the `var(--chart-*)` variables.
- Status is always icon + word (`StatusBadge`), never color alone. Keep the global
  `:focus-visible` ring (never `outline-none`). One primary action per screen or row.
- Build dialogs, menus, toasts and segmented controls from `components/ui/`.

### Phased development
- Do NOT build everything at once
- The user guides through strict phases
- Frontend-first approach: build UI with mock data, then wire backend one piece at a time

---

## 🔑 Environment Variables

### Frontend (`.env.local`)
```
NEXT_PUBLIC_SUPABASE_URL=https://jqnemicgsjjuvgtackbr.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<key>
```

### Backend (Supabase secrets for Edge Functions)
```
SPOTIFY_CLIENT_ID=<from Spotify Developer Dashboard>
SPOTIFY_CLIENT_SECRET=<from Spotify Developer Dashboard>
CRON_SECRET=<openssl rand -hex 32>                 # Scheduler build: cron → worker / sync
GROQ_API_KEY=<from console.groq.com — free tier>   # M4 ai-chat
GROQ_MODEL=<optional; default llama-3.3-70b-versatile>
SUPABASE_URL=<auto-injected>
SUPABASE_SECRET_KEYS=<auto-injected JSON, {"default":"sb_secret_…"}; preferred>
SUPABASE_SERVICE_ROLE_KEY=<auto-injected legacy key; fallback only>
```

### Supabase Vault (created in the SQL editor, never in a migration file)
```
project_url  = https://jqnemicgsjjuvgtackbr.supabase.co
cron_secret  = <same value as CRON_SECRET>
```

---

## 🧪 Development Commands

```bash
# Frontend
cd playlisting-frontend
npm run dev              # Start dev server (http://localhost:3000)
npm run build            # Production build (validates types + compiles)
npm run lint             # ESLint
npm test                 # Vitest — the pure rule files (also the backend's placement-logic.ts)
npx tsc --noEmit         # Fast typecheck (used after each slice)

# Backend (Supabase CLI) — run from playlisting-backend/
supabase functions deploy placements
supabase functions deploy run-placement-jobs
supabase functions deploy sync-playlists
supabase functions deploy playlist-actions
supabase functions deploy ai-chat
supabase functions deploy run-scheduled-tasks   # retired; redeploy once so it needs the cron secret
supabase secrets set CRON_SECRET=xxx
supabase secrets list    # verify all secrets present
```

- `supabase/config.toml` carries `verify_jwt` per function (off for the three that cron calls:
  `run-placement-jobs`, `run-scheduled-tasks`, `sync-playlists`), so a plain deploy ships the
  right setting. **Never run `supabase config push`** with it: it holds function settings only
  and would overwrite the dashboard's Auth settings with CLI defaults.
- SQL migrations (002–011) are run manually in the Supabase SQL Editor, in order.
- Project ref: `jqnemicgsjjuvgtackbr`.

**Deploying the Scheduler build (order matters):** new secret key `default` exists → set
`CRON_SECRET` → create the two Vault entries → run `009` → deploy the six functions → run `010`
→ check `select created, status_code, timed_out, content from net._http_response order by
created desc limit 10;` (a 401 means the two secrets differ; `timed_out` is normal) → log out and
in again (new Spotify permission) → deactivate the legacy API keys. Between `009` and `010`
scheduled removals are paused.

**Calling a function by hand:** a user function needs a real user JWT (`Authorization: Bearer
<access token>`); a cron function needs `-H 'x-cron-secret: <CRON_SECRET>'`. The service role
key no longer identifies anyone.

---

## 🎨 Design System

- **Themes**: dark (default) and light, switched by `data-theme` on `<html>`. The choice is
  stored in `localStorage` and applied by an inline script before first paint (`utils/theme.ts`).
- **Tokens** (`app/globals.css`, exposed to Tailwind through `@theme inline`):
  surfaces `background · surface · raised · raised-hover · border · border-strong · overlay`;
  text `foreground · muted · on-solid`; accent and status `accent · accent-hover · success ·
  warning · danger · info · neutral`; charts `chart-positive · chart-negative · chart-1/2/3`
  plus CSS-only `--chart-grid · --chart-axis · --chart-cursor`.
- **Accent**: emerald. Primary button = `bg-accent text-on-solid hover:bg-accent-hover`.
  A status tint behind its own text goes up to `/15`.
- **Typography**: Geist Sans + Geist Mono (loaded via `next/font`)
- **Icons**: `lucide-react` exclusively
- **Resize handles**: 5px wide/tall, `border` → accent tint on hover
- **Components**: All "use client" — interactive via Zustand store
