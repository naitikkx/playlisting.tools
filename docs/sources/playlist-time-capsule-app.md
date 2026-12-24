---
title: "Playlist Time Capsule (reference app source)"
type: source
tags: [scheduling, spotify, reference-implementation]
created: 2026-12-25
updated: 2026-12-25
raw: raw/playlist-time-capsule/
author: unknown (a Lovable-generated project, dropped in by Naitik)
published: source tree, undated
ingested: 2026-12-25
---

# Source — Playlist Time Capsule (reference app source)

**Raw:** `docs/raw/playlist-time-capsule/` · a TanStack Start + TypeScript + Tailwind project
(its README is the stock Lovable one) · the code that [[playlist-scheduler-spec]] describes

> [!warning] How this source may be used
> **Behaviour reference only.** We read it to see how a rule is expressed in code. We do not copy
> its code, and nothing in it is run: it is somebody else's project with its own dependencies and
> an `.env` file we do not open. Our implementation is written against our own architecture.

## What it is

A single-page "Playlist Scheduler": one route (`src/routes/index.tsx`, about 700 lines) holds the
form and the job list, and a handful of small files in `src/lib/` hold the logic. That smallness
is its value as a reference: each rule from the spec is a few lines you can point at.

| File | What it shows |
| ---- | ------------- |
| `src/lib/scheduling.ts` | Duration arithmetic and `IMMEDIATE_ADD_DELAY_MS = 30_000`, the "today means in 30 seconds" rule |
| `src/lib/spotify.server.ts` | The safe removal: read `snapshot_id`, read every item, act only on exactly one copy, read again |
| `src/lib/placement-status.ts` | `FINISHED_STATUSES`: six statuses the worker never touches again |
| `src/lib/insights.ts` | `computeInsights`: the window maths and the spike rule, 46 lines |
| `roadmap.md` | Its own checklist, including what it could **not** do |

## What we took from it

- **The removal rule in one glance.** `positions.length === 0` → not found; `> 1` → duplicate
  found; otherwise delete and verify. Ours is `decideRemoval` plus `safeRemove`; see
  [[scheduling-and-the-worker]].
- **The window maths for insights.** A window's change is measured from the *oldest reading
  inside the window* to the newest and divided by the days between those two readings, not by
  the window's nominal length. That keeps an average right when tracking is young or days are
  missing. Averages are withheld until seven readings exist. Our `windowChange` in
  `playlisting-frontend/utils/insights.ts:80` follows the same rule.
- **A baseline that excludes the day being judged**, so a spike cannot raise its own average.
- **Which statuses count as finished**, and so what "Clear finished" may delete.

## What its own roadmap admits

Its `roadmap.md` lists three items as blocked, and each one is a limit we inherit, because they
are limits of Spotify and of scheduling, not of that codebase:

- *Exact-time execution* — blocked by scheduling delays and network latency. Ours is "the first
  minute tick after it is due" for the same reason.
- *Specific-copy deletion* — blocked by Spotify's API. This is why duplicates are left alone
  rather than resolved.
- *Live Spotify end-to-end verification* — never done there.

## Where we chose differently

- **`removal_blocked` is declared but never produced.** Its removal result type is
  `"removed" | "not_found" | "duplicate_found" | "failed"`; the status appears only in labels and
  in the list of finished statuses. We set it when Spotify answers 401, 403 or 404.
- **It sends `positions` with the delete.** The current Spotify reference documents only `uri`
  per item for tracks, so we send the URI and the snapshot.
- **It judges only the newest day for a spike**, which fits a once-a-day reading. We read on
  every sync and judge the last completed day too ([[0007-placement-jobs-and-safe-removal]]).
- **Its tables are server-only; ours are read by the browser through RLS.**
- **It is one screen.** Ours spreads the same abilities over an existing tri-pane app, so the
  work was mostly deciding where each thing lives and what the user sees first.

Related: [[playlist-scheduler-spec]] · [[0007-placement-jobs-and-safe-removal]] ·
[[scheduling-and-the-worker]]
