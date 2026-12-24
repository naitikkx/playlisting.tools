---
title: "0004 — Spotify first, database second"
type: decision
tags: [architecture, data, consistency, spotify]
created: 2026-08-19
updated: 2026-08-19
status: active
decided: 2026-07
sources: []
code: [playlisting-backend/supabase/functions/playlist-actions/index.ts, playlisting-backend/supabase/functions/sync-playlists/index.ts]
---

# 0004 — Spotify first, database second

**Status:** active

## Context

Our Postgres holds a **cache** of Spotify's data — playlists, tracks, positions. Every write
therefore touches two systems, and they can disagree. Without a distributed transaction (which
we cannot have across an HTTP API), one of them must be authoritative.

## Decision

**Spotify is the source of truth. Write it first, then reconcile our DB. Never the reverse.**

Every branch in `playlist-actions/index.ts` follows this: add (`:131`), remove (`:211`), and
shuffle (`:261`) each call Spotify, check the response, and only then touch Postgres.

## Why this order

Consider the two failure modes:

| Order | If the second step fails | Result |
| ----- | ------------------------ | ------ |
| **Spotify → DB** | Spotify changed, our cache is stale | **Self-healing.** The sync engine notices and fixes it. |
| DB → Spotify | Our DB claims a change that never happened | **Lies to the user.** The UI shows a track that's still on Spotify. |

The first is a cache miss. The second is corruption. And critically, **the recovery for the first
already exists and runs anyway**: the sync engine compares Spotify's `snapshot_id` against ours
(`sync-playlists/index.ts:318`) and re-pulls the tracklist on any mismatch. A missed DB write
self-corrects within 15 minutes without a single line of extra code.

There's also an authority argument: other clients change these playlists. The curator edits in the
Spotify app, a collaborator adds a song, our own scheduled worker fires. Only Spotify sees all of
it. Any design treating our DB as authoritative would have to reconcile those anyway — this way,
reconciliation is the *only* mechanism instead of a second one.

## The shuffle case, which shows the principle sharply

Shuffle is destructive: it `PUT`s a full replacement tracklist. Shuffling from our cached copy
would silently **delete any track added elsewhere since the last sync**.

So shuffle re-fetches the live tracklist from Spotify first (`playlist-actions/index.ts:261`,
paginating with `fields=items(is_local,track(id,uri)),next`), shuffles *that*, and writes it back.
The comment in the code is explicit: *"authoritative — so a destructive replace never drops tracks
added elsewhere."* **Read authoritative before you write destructively.**

## Consequences

**Good.** Failures degrade to staleness, never to lies. The sync engine doubles as the repair
mechanism. Concurrent editing from other clients is handled by construction.

**Bad.** Writes are slower (a Spotify round-trip before local state settles) — mitigated by
[[optimistic-ui]]. And our DB can be briefly wrong, so anything user-visible must tolerate a
window of staleness.

Related: [[sync-engine]] · [[the-action-layer]] · [[optimistic-ui]]
