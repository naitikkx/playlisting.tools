---
title: The Action Layer
type: system
tags: [architecture, writes, api, spotify]
created: 2026-08-19
updated: 2026-12-25
sources: []
code: [playlisting-frontend/utils/actions.ts, playlisting-frontend/app/api/playlist-actions/route.ts, playlisting-backend/supabase/functions/playlist-actions/index.ts]
---

# The Action Layer

The set of parameterized primitives that change something: `searchTracks`, `addTrack`,
`removeTrack`, `shufflePlaylist`, and the job primitives in `utils/placements.ts`. **This is the most load-bearing abstraction
in the project** — the reason a whole conversational interface could be added in M4 without
writing a single new write path.

## The path a write takes

```
 Browser                  Next.js                Edge Function            Spotify
─────────                ─────────              ──────────────           ─────────
 removeTrack()  ──POST──▶ /api/playlist-actions
 utils/actions.ts         · getUser()  ← identity from the VERIFIED session
                          · sends no user_id
                          └─Authorization: Bearer <JWT>─▶ playlist-actions
                                                 · requireUser() verifies the JWT
                                                 · refresh Spotify token
                                                   (needs CLIENT_SECRET)
                                                 · assertOwnership()
                                                 · DELETE /items ─────────▶ ✅
                                                 · then reconcile Postgres
```

Three layers, each with exactly one job:

| Layer | Job | Location |
| ----- | --- | -------- |
| Client helper | uniform call + error shape | `utils/actions.ts:9` — `postAction` |
| Next route | **stamp identity** | `app/api/playlist-actions/route.ts:19` — `getUser()` |
| Edge function | token refresh, ownership, Spotify, DB | `playlist-actions/index.ts` |

## Why the middle layer exists at all

It looks like a pass-through, and it is — except for one job. The route turns the **session
cookie** into a credential the edge function can check: it confirms a signed-in user and forwards
their access token (`app/api/playlist-actions/route.ts:44`, the `Authorization` header). The
function verifies that token itself with `requireUser`, so a `user_id` in a body means nothing
and no caller can act as someone else. Details on [[auth-flow]].

It's here rather than in the edge function because the session cookie is a Next.js/`@supabase/ssr`
concern. The edge function never parses cookies.

Note the asymmetry with reads, which need no such route: reads go **browser → Postgres directly**
under [[row-level-security]]. Writes need a server because refreshing a Spotify token requires the
**client secret**, which can never reach a browser. That single constraint explains why this app
has an API layer for writes and none for reads.

## Defense in depth

Ownership is checked **twice**: `assertOwnership` in the edge function
(`playlist-actions/index.ts:126`, before any write branch), and — for AI-initiated writes — again
in the gate (`gateRemoveTrack`, `ai-chat/index.ts:330`). Redundant on purpose: the edge function runs under
`service_role`, which bypasses RLS, so the database will not save us here.

## Why the AI needed no new write path

`removeTrack` takes `(playlistId, trackId)` and nothing else. It doesn't read component state, or
know what a "selected playlist" is, or care who called it. **UI-agnostic by construction.**

So when the [[confirmation-gate]] fires and the user clicks Confirm,
`ChatBotPanel.tsx:121` calls the same `removeTrack` the manual button calls. Every property the
manual path earned — ownership checks, [[0004-spotify-first-db-second]], `track_history` audit
rows, error shape — the AI path inherited for free, and **cannot diverge from**, because there is
only one implementation.

This is why `ROADMAP.md` sequences M2 (manual writes) before M4 (AI): the AI is a second caller of
an existing action layer, not a second implementation of it. Building them in the other order
would have produced two write paths and two sets of bugs. The same reasoning extends to M6's
Telegram bot — a third caller, no new writes.

## The five primitives

| Primitive | Where | Notes |
| --------- | ----- | ----- |
| `searchTracks` | `playlist-actions/index.ts:95` | Read-only; no playlist needed |
| `addTrack` | `:131` | Optional `position`; appends by default |
| `removeTrack` | `:177` | Body is `{items:[{uri}]}` — `items`, not `tracks` (2026 API). Removes every copy, unlike a scheduled removal |
| `shufflePlaylist` | `:213` | Fisher-Yates over a **live** re-fetch — see [[0004-spotify-first-db-second]]. Refuses when the playlist holds anything it could not put back (local files, episodes, unavailable items) or when it could not read every entry |

A second family goes through its own function, `placements`, by the same three-layer path
(`utils/placements.ts` → `/api/placements` → `placements/index.ts`):

| Primitive | Server action | Notes |
| --------- | ------------- | ----- |
| `createPlacements` | `create` | One job per playlist; nothing touches Spotify until the worker runs |
| `createRemoval` | `create_removal` | For a track already in the playlist |
| `undoJob` · `cancelJob` · `markJobRemoved` · `setJobRemoveAt` | `undo` · `cancel` · `mark_removed` · `set_remove_at` | Each answers with the job's resulting status; **409** when the job has moved on |
| `dismissJob` · `clearFinishedJobs` | `clear_finished` | Delete finished rows only; playlists untouched |

How those behave is on [[scheduling-and-the-worker]].

Related: [[confirmation-gate]] · [[0004-spotify-first-db-second]] · [[optimistic-ui]] · [[sync-engine]]
