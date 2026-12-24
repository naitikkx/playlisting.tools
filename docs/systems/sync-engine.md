---
title: The Sync Engine
type: system
tags: [backend, spotify, cron, caching]
created: 2026-08-19
updated: 2026-12-25
sources: []
code: [playlisting-backend/supabase/functions/sync-playlists/index.ts]
---

# The Sync Engine

`sync-playlists` — 727 lines, the largest single file in the project. It keeps our Postgres cache
in step with Spotify, and it is what makes [[0004-spotify-first-db-second]] safe: it's the repair
mechanism that a failed DB write falls back on.

## Two modes, one function

| Mode | Proof of caller | Trigger | What it does |
| ---- | --------------- | ------- | ------------ |
| **Cron batch** | `x-cron-secret` header | pg_cron, every 15 min | Syncs the 20 stalest playlists across all users |
| **Per-user** | the user's JWT (body: `{discover?}`) | "Sync now" button; first login | Syncs that user's playlists now; with `discover`, imports new ones first |

The credential picks the mode, never the body ([[auth-flow]]). Entry point `Deno.serve` at
`sync-playlists/index.ts:667`; the per-user branch is `handleUserSync` at `:579`.

## The optimization that makes it cheap: `snapshot_id`

Spotify gives every playlist a `snapshot_id` — a version tag that changes whenever its contents
change. Fetching a playlist's *metadata* is one cheap call; fetching its full tracklist is many
paginated ones.

So the engine compares first (`:318`): if `meta.snapshot_id === playlist.snapshot_id`, **skip
entirely** — no tracklist fetch, no diff, no writes. Only on a mismatch does it pull the full
tracklist and reconcile.

Most playlists don't change most days, so the common path costs one API call. This is the same
idea as an HTTP `ETag`: ask "did this change?" before asking "what is it now?"

## Discovery

`discoverPlaylists` (`:254`) calls `GET /me/playlists` and inserts rows for playlists the user
**owns** (`owner.id` matches their Spotify user id) plus **collaborative** ones they can edit;
playlists they merely follow are skipped. A collaborative playlist can show up for several of our
users but the table has one owner per playlist, so the insert is "first come, first served" and
a playlist never changes hands. Upsert deliberately leaves `snapshot_id` untouched, so a freshly imported playlist has `snapshot_id =
NULL` and therefore *cannot* match — guaranteeing a full tracklist pull on its first sync.

This ran late in the project's life: before M1, the sync engine only refreshed playlists already
in the table and never found new ones, so the first playlist row was hand-seeded via SQL.

## The analytics side effect

Every run also upserts the current follower count into `playlist_stats` (`:384`, the
`playlist_stats` upsert). That daily snapshot is what every growth number and chart derives from
— the sync engine is quietly the data collector for analytics, not just a cache refresher.

Two guards keep that data honest, and both follow one principle: **"we could not read it" must
never be stored as a value.** If Spotify sends no follower count, no reading is written (a stored
0 would look like everyone leaving, and the next real reading like a huge spike; see
[[0007-placement-jobs-and-safe-removal]]). And `fetchAllPlaylistItems` (`:179`) throws rather
than return an empty list when Spotify reports entries but none were readable tracks, because the
caller deletes whatever is missing from that list. Entries are read as `item ?? track`
(`entryTrack` in `_shared/spotify.ts:17`): Spotify renamed the field, and the old name's removal
would otherwise look exactly like every playlist being emptied.

A consequence worth knowing: because playlists are processed in a **staleness rotation**, snapshots
land at different times of day for different playlists. That's deliberate (no thundering herd), and
follower velocity is low enough (~0.4/hr) that the jitter is noise. `captured_on` (the date, used
as the chart key) and `captured_at` (the exact reading time, added by migration `006`) are stored
separately so the jitter stays auditable.

## The ceiling

`BATCH_SIZE = 20` (`:80`) every 15 minutes ≈ **1,920 playlist-syncs/day**. Under that, every
playlist gets a daily follower snapshot; past it, daily coverage silently slips — charts get gaps
before anything looks broken.

Levers in order: raise `BATCH_SIZE` or cron frequency → then Spotify rate limits and the edge
function's time budget bind → then a real job queue plus a Spotify quota extension. Not worth
building until measured (thousands of curators).

## Three triggers, one engine

1. **pg_cron**, every 15 min — migration `003`, background freshness
2. **"Sync now" (⟳)** in the sidebar — user-initiated immediacy
3. **On login** — `LoginSyncTrigger` fires once on `?login=1` (set by `auth/callback/route.ts:60`),
   with `discover: true` so a new user's playlists appear without any action

Related: [[0004-spotify-first-db-second]] · [[the-action-layer]] · [[auth-flow]]
