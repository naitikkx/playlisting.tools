# CLAUDE.md — Playlisting Tools

> **One-liner**: A Command Center for Spotify playlist curators — manage playlists, analyze growth, and schedule song operations, either directly through the UI or via conversational AI (Web UI + Telegram bot/Discord bot).

---

## 🧠 Project Vision

An omnichannel platform where a Spotify curator can:
- **Manage** playlists (add/remove tracks, batch operations)
- **Analyze** growth (follower trends, track churn, age distribution)
- **Schedule** future song removals (e.g., "remove in 30 days")
- **Sync** across a Web UI and a Telegram bot in real-time

Every operation can be performed **two ways**: directly/manually through the UI (buttons, forms, track tables) _or_ conversationally via the AI bot. The AI is an additional interface layered on top of the same actions — not the only path to them.

---

## 🏗️ Architecture

```
playlisting.tools/
├── playlisting-frontend/     # Next.js 16 App Router (React 19)
└── playlisting-backend/      # Supabase: schema, migrations, edge functions
```

### Tech Stack

| Layer             | Technology                                         |
| ----------------- | -------------------------------------------------- |
| **Frontend**      | Next.js 16 (App Router), React 19, TypeScript      |
| **Styling**       | TailwindCSS v4, `lucide-react` icons               |
| **State**         | Zustand v5 (global UI state)                       |
| **Layout**        | `react-resizable-panels` v4 (IDE-like tri-pane)    |
| **Charts**        | Recharts 3.x (live — Analytics tab)                |
| **Database**      | Supabase (PostgreSQL), Row-Level Security           |
| **Auth**          | Supabase Auth (Spotify OAuth, PKCE flow)           |
| **Backend Logic** | Supabase Edge Functions (Deno)                     |
| **Realtime**      | Supabase Realtime (WebSockets) _(planned M5)_      |
| **Scheduling**    | `pg_cron` inside Supabase Postgres                 |
| **AI**            | **Groq** (`llama-3.3-70b-versatile`) manual tool-use loop — NOT LangChain. Read tools live; first write (`remove_track`) live behind a **confirmation gate** (3a); more writes pending (3b). Provider-agnostic behind `/api/chat`; swap to Claude later. |
| **Bot**           | Telegram Bot API _(planned M6)_                    |

---

## 📁 File Map

### Frontend (`playlisting-frontend/`)

```
app/
├── page.tsx                    # Root → redirects to /dashboard
├── layout.tsx                  # Root layout (Geist font, global CSS)
├── globals.css                 # Tailwind v4 base styles
├── login/page.tsx              # "Sign in with Spotify" page
├── auth/callback/route.ts      # PKCE code exchange + token capture → /dashboard?login=1
├── dashboard/page.tsx          # Tri-pane resizable layout (main UI)
└── api/
    ├── sync/route.ts           # POST: trigger per-user sync (derives user_id server-side)
    ├── playlist-actions/route.ts  # POST: proxy for search/add/remove/shuffle (server-derived id)
    └── chat/route.ts           # POST: AI chat proxy → ai-chat edge fn (derives user_id) [M4]

components/
├── PlaylistSidebar.tsx         # Left pane — LIVE playlists + search + "Sync now" (⟳)
├── ActiveTracklist.tsx         # Middle pane — LIVE tracks; add/remove/shuffle/schedule
├── AddTrackSearch.tsx          # "＋ Add tracks" popover (debounced Spotify search → add)
├── ScheduleModal.tsx           # Dialog: schedule a removal (dup-detect + overwrite + confirm)
├── AnalyticsPanel.tsx          # Middle pane — LIVE Recharts (Daily Follower Change, Track Age,
│                               #   Track Turnover ComposedChart, Top Artists) [M3 done]
├── HistoryPanel.tsx            # Middle pane — LIVE add/remove churn log (History tab)
├── SchedulesPanel.tsx          # Middle pane — pending/done scheduled tasks + cancel (Schedules tab)
├── ChatBotPanel.tsx            # Right pane — LIVE AI chat (Groq) → /api/chat; renders the write
│                               #   confirm/cancel card from a pending_action [M4 Slice 1-3a]
├── NotesPanel.tsx              # Bottom pane — horizontal sticky notes [mock]
└── LoginSyncTrigger.tsx        # Invisible: fires one-time sync after a fresh login (?login=1)

stores/
└── uiStore.ts                  # Zustand: activePlaylistId, activeMiddleTab, isBottomPanelOpen,
                                #          dataVersion (+ bumpDataVersion → refresh all panels)

types/
└── db.ts                       # Typed DB row shapes (Playlist, Track, PlaylistDetail, etc.)

utils/
├── format.ts                   # Shared formatters: relativeTime / formatCount / formatDate
├── sync.ts                     # Client helper: syncNow(discover) → /api/sync
├── actions.ts                  # Client helpers: searchTracks / addTrack / removeTrack / shufflePlaylist
└── supabase/
    ├── client.ts               # Browser-side Supabase client
    ├── server.ts               # Server-side Supabase client (cookies)
    ├── middleware.ts           # Supabase middleware client factory
    └── queries.ts              # Data-access layer: all typed reads + schedule/cancel writes

middleware.ts                   # Auth guard: refreshes tokens, redirects unauthenticated users
```

### Backend (`playlisting-backend/supabase/`)

```
schema.sql                      # Full schema: 6 tables, 3 enums, RLS, triggers, indexes

migrations/  (run manually in the Supabase SQL Editor, in order)
├── 002_add_sync_columns.sql        # snapshot_id (playlists), spotify_refresh_token (profiles)
├── 003_setup_pg_cron.sql           # pg_cron → sync-playlists every 15 min
├── 004_schedule_worker_cron.sql    # pg_cron → run-scheduled-tasks every 5 min
├── 005_playlist_stats.sql          # daily follower snapshots table (for growth charts)
├── 006_playlist_stats_captured_at.sql  # + captured_at (records the exact reading time)
├── 007_backfill_history_acted_at.sql   # fix: track_history "added" events → real added_at
└── 008_token_usage.sql             # per-user LLM token accounting [M4]

functions/
├── _shared/spotify.ts          # Shared: SPOTIFY_API const + refreshSpotifyToken()
├── sync-playlists/index.ts     # Sync engine. Modes: {} = cron stale-batch;
│                               #   {user_id, discover} = per-user import + sync (manual/login).
│                               #   Also snapshots followers → playlist_stats each run.
├── playlist-actions/index.ts   # Write ops: search / add / remove / shuffle (Spotify-first → DB)
├── run-scheduled-tasks/index.ts # Worker: executes due scheduled_tasks, marks completed/failed
└── ai-chat/index.ts            # [M4] Groq manual tool-use loop + 8 READ tools + 1 GATED write
                                #   tool (remove_track → returns pending_action, never executes) +
                                #   token logging + 429 backoff/retry. Body: {user_id, messages}.
                                #   GROQ_API_KEY secret. Confirm executes via /api/playlist-actions.
```

**M0–M3 deployed & live. M4 in progress** (see `../ROADMAP.md` → M4).

---

## 🗄️ Database Schema

8 tables with full RLS (6 in `schema.sql` + 2 added by migrations):

| Table              | Purpose                                                |
| ------------------ | ------------------------------------------------------ |
| `profiles`         | Extends `auth.users` — curator metadata, Spotify tokens |
| `playlists`        | Cached Spotify playlists (PK = Spotify playlist ID); `snapshot_id` |
| `tracks`           | Cached Spotify track metadata (shared, no user_id)     |
| `playlist_tracks`  | Junction: which tracks are in which playlists (+ position, added_at) |
| `track_history`    | Churn log: every add/remove with `acted_at`            |
| `scheduled_tasks`  | Pending future operations (e.g., "remove in 30 days")  |
| `playlist_stats`   | Daily follower snapshots (migration `005/006`) — growth charts |
| `token_usage`      | Per-user LLM token spend (migration `008`) — M4         |

**Planned (M4 Slice 3):** `playlist_shuffle_snapshots` — pre-shuffle track order for `undo_shuffle`.

**Key relationships**: `profiles → playlists → playlist_tracks ← tracks`, `profiles → {track_history, scheduled_tasks, token_usage}`, `playlists → playlist_stats`

---

## ✅ Implementation Status

> Build now tracked as milestones **M0–M6** in `../ROADMAP.md` (with a teaching log per slice).
> Everything below is **deployed and working against real Spotify data.**

### ✅ M0 — Go Live (backend deployed)
- [x] Schema + migrations `002`/`003` run on Supabase; auth verified end-to-end
- [x] `sync-playlists` Edge Function deployed; Spotify secrets set
- [x] `pg_cron` live — sync every 15 min; verified via `cron.job_run_details`

### ✅ M1 — Live Read Path (mocks → real data)
- [x] Data-access layer (`utils/supabase/queries.ts`) + typed shapes (`types/db.ts`)
- [x] `PlaylistSidebar`, `ActiveTracklist`, `HistoryPanel` all on real data (loading/error/empty)
- [x] **Playlist discovery/import** — `sync-playlists` gained a `{user_id, discover}` mode
- [x] **3 sync triggers**: 15-min cron · "Sync now" button (⟳) · on-login auto-sync

### ✅ M2 — Manual Write Path (direct-UI operations)
- [x] `playlist-actions` edge fn + `/api/playlist-actions` proxy (server-derives user_id)
- [x] **Add** (Spotify search popover) · **Remove** (optimistic + rollback) · **Shuffle**
      (Fisher-Yates replace, keeps `added_at`) · **Schedule removal** (modal, dup-detect, cancel)
- [x] Scheduler worker `run-scheduled-tasks` + pg_cron `004` (every 5 min)

### ✅ M3 — Analytics (real Recharts)
- [x] `playlist_stats` daily follower snapshots (migrations `005/006`) captured by sync engine
- [x] Analytics tab: **Daily Follower Change** (green/red bars) · **Track Age** (months) ·
      **Track Turnover** (ComposedChart: churn bars + total-tracks line) · **Top Artists**
- [x] Charts derive from track_history / playlist_tracks / playlist_stats (queries in `queries.ts`)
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

### Not yet built:
- [ ] **M5** — Realtime sync (Supabase Realtime → `bumpDataVersion()`)
- [ ] **M6** — Telegram bot (second client on the same action layer; likely where MCP enters)

### 🔒 Pre-launch security TODO
- [ ] Rotate the `service_role` key (it was pasted in chat + is hardcoded in migrations
      `003`/`004`); then re-run both cron migrations with the fresh key + update `.env.local`.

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
  - **Search** — `GET /search?q=…&type=track&limit=10`
- Use **`@supabase/ssr`** for auth in App Router — no `localStorage`
- Use **`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`** (not `ANON_KEY`) — Supabase renamed this

### Data & write patterns (the spine of the app)
- **Reads → browser client + RLS.** Components fetch via `utils/supabase/queries.ts` with the
  user's session; RLS scopes to their own rows. Never hand-filter by `user_id`.
- **Writes to Spotify → server-side only.** Refreshing the Spotify token needs the client secret
  (a Supabase secret), so writes go: browser → Next `/api/*` route (derives `user_id` from the
  verified session, never trusts the client) → edge function → Spotify → DB.
- **Spotify-first, DB-second.** Every mutation writes Spotify (source of truth), then reconciles
  our DB. If the DB step misses, `sync-playlists` fixes it later via `snapshot_id` diffing.
- **Optimistic UI + rollback** for user-facing mutations (see `ActiveTracklist` remove).
- **`dataVersion`** in `uiStore` is the global "data changed → refetch" signal: bump it after a
  sync/write and every panel's fetch effect (which lists it in deps) re-runs. (M5 realtime will
  just call `bumpDataVersion()` on a WebSocket event.)
- **The action layer = the AI's toolbox.** `searchTracks / addTrack(…, position) / removeTrack /
  shufflePlaylist / scheduleRemoval` are parameterized primitives. M4's AI resolves language →
  IDs, then calls these exact functions. Keep them UI-agnostic.
- **Scheduling = a promise + a worker.** Writing `scheduled_tasks` does nothing to Spotify yet;
  `run-scheduled-tasks` (pg_cron, every 5 min) executes due tasks.

### AI / tool-use (M4)
- **Manual tool-use loop over Groq** (OpenAI-compatible: `api.groq.com/openai/v1/chat/completions`,
  `tools:[{type:"function",function:{...}}]`, response `choices[0].message.tool_calls` with
  JSON-string `arguments`, tool results as `{role:"tool", tool_call_id, content}`). Provider-agnostic
  behind `/api/chat` — swapping providers touches only `ai-chat/index.ts`'s `callGroq` + declaration
  format. (We started on Gemini; college Google account had free tier disabled → `limit:0`.)
- **Tools return small, COMPUTED results** (the DB does filtering + math) — never raw table dumps.
  This is the token-cost lever. Each tool is scoped by `user_id` (service role bypasses RLS, so tools
  filter explicitly). See the 8 read tools in `ai-chat/index.ts`.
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
GROQ_API_KEY=<from console.groq.com — free tier>   # M4 ai-chat
GROQ_MODEL=<optional; default llama-3.3-70b-versatile>
SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY=<auto-injected in Edge Functions>
```

---

## 🧪 Development Commands

```bash
# Frontend
cd playlisting-frontend
npm run dev              # Start dev server (http://localhost:3000)
npm run build            # Production build (validates types + compiles)
npm run lint             # ESLint
npx tsc --noEmit         # Fast typecheck (used after each slice)

# Backend (Supabase CLI) — run from playlisting-backend/
supabase functions deploy sync-playlists
supabase functions deploy playlist-actions
supabase functions deploy run-scheduled-tasks
supabase functions deploy ai-chat        # [M4]
supabase secrets set SPOTIFY_CLIENT_ID=xxx SPOTIFY_CLIENT_SECRET=xxx
supabase secrets set GROQ_API_KEY=xxx    # [M4]
supabase secrets list    # verify all secrets present

# SQL migrations (002–008) are run manually in the Supabase SQL Editor, in order.
# Project ref: jqnemicgsjjuvgtackbr  (SUPABASE_URL = https://jqnemicgsjjuvgtackbr.supabase.co)
# Invoke a deployed function directly (the CLI's `functions invoke` is removed):
#   curl -i -X POST '<SUPABASE_URL>/functions/v1/<name>' \
#     -H 'Authorization: Bearer <SERVICE_ROLE_KEY>' -H 'Content-Type: application/json' -d '{}'
```

---

## 🎨 Design System

- **Theme**: Dark mode only (`zinc-950` background, `zinc-900` panels)
- **Accent**: Emerald (`emerald-400`/`emerald-500`) for active states, CTAs
- **Typography**: Geist Sans + Geist Mono (loaded via `next/font`)
- **Icons**: `lucide-react` exclusively
- **Resize handles**: 5px wide/tall, `zinc-800` → `emerald-500/20` on hover
- **Components**: All "use client" — interactive via Zustand store
