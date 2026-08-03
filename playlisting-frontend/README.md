# 🎧 Playlisting Tools

**A Command Center for Spotify playlist curators** — manage playlists, track their growth, and
schedule song operations, either directly through the UI or conversationally via an AI assistant.

Every action works **two ways**: manually in the UI *and* through natural language with the AI. The
AI is an extra interface layered on the same operations, not the only path to them. *(The AI answers
questions today and can remove a track — always asking you to confirm first; more write actions are
landing next — see Status.)*

---

## ✨ Features (working today)

- 🔐 **Spotify login** via OAuth (PKCE) through Supabase Auth
- 📥 **Auto-import** your owned playlists from Spotify
- 📋 **Live dashboard** — real playlists, tracks, album art, and follower counts
- ➕ **Add tracks** via a built-in Spotify search
- 🗑 **Remove tracks** (optimistic UI, rolls back on failure)
- 🔀 **Shuffle** a whole playlist for freshness
- ⏰ **Schedule removals** for a future date (with duplicate-detection + cancel)
- 🕓 **Churn history** — every add/remove logged and timelined per playlist
- 🔄 **Three sync triggers** — background (every 15 min), manual "Sync now", and on-login
- 📊 **Analytics** (Recharts) — daily follower change, track age, turnover, top artists
- 🤖 **AI assistant** — ask questions about your playlists in natural language, and remove a track
  by chat (with a confirm step before anything changes); more write actions landing next
- 💬 Telegram bot — *planned (M6)*

## 🧱 Tech Stack

| Layer | Technology |
| ----- | ---------- |
| Frontend | Next.js 16 (App Router), React 19, TypeScript, TailwindCSS v4 |
| State / Layout | Zustand v5, `react-resizable-panels` v4, `lucide-react` |
| Backend | Supabase — PostgreSQL (RLS), Edge Functions (Deno), `pg_cron` |
| Auth | Supabase Auth — Spotify OAuth (PKCE) |

## 🏗️ Architecture

```
playlisting.tools/
├── playlisting-frontend/   # Next.js 16 app (this package)
└── playlisting-backend/    # Supabase: schema.sql, migrations/, functions/
```

**How writes stay safe & consistent:**

```
browser (optimistic UI)
   → /api/* route  (derives your user_id from the verified session — never trusts the client)
   → Edge Function (holds the Spotify secret; refreshes the token)
   → Spotify  (source of truth)  →  our DB  (cache; sync reconciles any miss)
```

Reads go straight from the browser to Supabase, scoped automatically by Row-Level Security.

See [`CLAUDE.md`](./CLAUDE.md) for the full file map & conventions, and
[`../ROADMAP.md`](../ROADMAP.md) for the milestone-by-milestone build plan.

## 🚀 Getting Started

### 1. Frontend

```bash
cd playlisting-frontend
npm install
```

Create `.env.local`:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://<your-project>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<your-publishable-key>
```

Run the dev server:

```bash
npm run dev   # http://localhost:3000
```

### 2. Backend (Supabase)

1. Run `playlisting-backend/supabase/schema.sql`, then migrations `002` → `008` in order
   in the Supabase **SQL Editor** (replace the service-role placeholder in `003`/`004`).
2. Enable the **Spotify** provider under Authentication → Providers, and add the Supabase
   callback URL to your Spotify app's Redirect URIs.
3. Deploy the Edge Functions and set the secrets (Spotify + a free
   [Groq](https://console.groq.com) key for the AI):

```bash
cd playlisting-backend
supabase link --project-ref <your-project-ref>
supabase secrets set SPOTIFY_CLIENT_ID=xxx SPOTIFY_CLIENT_SECRET=xxx
supabase secrets set GROQ_API_KEY=xxx
supabase functions deploy sync-playlists
supabase functions deploy playlist-actions
supabase functions deploy run-scheduled-tasks
supabase functions deploy ai-chat
```

## 📂 Scripts

```bash
npm run dev        # dev server
npm run build      # production build (typechecks + compiles)
npm run lint       # ESLint
npx tsc --noEmit   # fast typecheck
```

## 🗺️ Status

**M0 (backend live) · M1 (live read path) · M2 (add/remove/shuffle/schedule) · M3 (analytics) — done.**
**M4 (AI chat) in progress** — read assistant works (Groq); the **confirmation gate** is live and
proven with `remove_track` (AI proposes → you Confirm → the real removal runs). Remaining write
tools (shuffle+undo, batch remove, scheduling) + a token-cost trim are the next slices.
Full plan + resume pointer in [`../ROADMAP.md`](../ROADMAP.md).

> ⚠️ **Pre-launch:** rotate the Supabase `service_role` key before going public (see ROADMAP).
