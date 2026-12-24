---
title: "0007 — Placement jobs and safe removal"
type: decision
tags: [scheduling, spotify, consistency, safety, insights]
created: 2026-12-25
updated: 2026-12-25
status: active
decided: 2026-12
sources: [playlist-scheduler-spec, playlist-time-capsule-app]
code: [playlisting-backend/supabase/migrations/009_placement_jobs.sql, playlisting-backend/supabase/functions/_shared/safe-remove.ts, playlisting-backend/supabase/functions/_shared/placement-logic.ts, playlisting-backend/supabase/functions/run-placement-jobs/index.ts, playlisting-frontend/utils/insights.ts]
---

# 0007 — Placement jobs and safe removal

**Status:** active

## Context

The first scheduler could say one thing: *remove this track at time X*
(`scheduled_tasks`, three statuses). The product curators actually sell is a **placement**: a
track goes in at a chosen time and position, stays for a paid duration, and comes out. And the
removal it performed was a bare `DELETE`, which on Spotify takes every copy of the track.

[[playlist-scheduler-spec]] describes the fuller behaviour, and [[playlist-time-capsule-app]] is
a working app we could read to see each rule in code. This page records the choices we made
building our own version, including the places we chose differently.

## Decision

1. **One job row follows a track through its whole stay**, as a state machine of ten statuses,
   in a new table `placement_jobs`. The old table is copied across once and retired.
2. **Removal is count, then delete, then verify.** Delete only when exactly one copy exists.
3. **A failed add is never retried. A failed removal always is.**
4. **`snapshot_id` is sent with the delete but is not relied on as a guard.**
5. **The follower-spike rule judges the last completed day as well as the newest one.**

How the machinery works is on [[scheduling-and-the-worker]]; this page is the *why*.

## Why count, delete, verify

Spotify's delete-by-URI has no way to say "this copy". It removes all of them. A curator who
re-added a song on purpose would lose their own copy to our timer, silently. So `safeRemove`
(`safe-remove.ts:93`) counts first and `decideRemoval` (`placement-logic.ts:207`) allows the
delete only at exactly one copy. Zero copies means someone already took it out (`not_found`);
two or more means we cannot tell ours from theirs, so we touch nothing and ask the human
(`duplicate_found`).

The second read exists because **"200 OK" is Spotify's claim and the playlist is the truth.** If
the track is still there after an accepted delete, the job says `failed` and keeps Spotify's
response, instead of reporting a removal that did not happen. The general idea is the one behind
[[0004-spotify-first-db-second]]: when two systems can disagree, decide which one is the
authority and go and look at it.

The cost is requests: a removal reads the playlist at least twice, plus two small version reads
per count. For a job that runs once per placement, that is cheap insurance.

## Why adds are never retried but removals are

The two operations fail differently, so they get opposite rules.

- **An add is not idempotent.** If the request reached Spotify but the answer got lost, trying
  again adds a second copy, and that second copy later blocks the removal with
  `duplicate_found`. So an add that fails, or a run that dies mid-add (`recoverStuckJobs`,
  `run-placement-jobs/index.ts:109`), ends as `failed` with a note to check the playlist. A
  person decides.
- **A safe removal is idempotent by construction.** Every attempt starts by counting what is
  really there, so running it twice cannot remove too much. A Spotify error simply puts the job
  back to `in_playlist`, still due (`classifyRemovalError`, `placement-logic.ts:217`). Only 401,
  403 and 404 stop the retrying, because no amount of waiting fixes a revoked permission.

The rule of thumb this encodes: **retry what you can check, hand a human what you cannot.**

## Why `snapshot_id` is not a guard

The spec says the removal "includes the playlist version the app read, to guard against changes
made in between". We send it too (`safe-remove.ts:135`, `snapshot_id: found.snapshotId`), but
Spotify's documentation says the API makes the change *"even if more recent changes have been made
to the playlist"*: it applies the delete to that version and merges the result into the latest
one. A stale snapshot is not refused. So a copy added in the instant between our count and our
delete is not protected by the snapshot.

What we rely on instead is doing the checking ourselves: `countCopies` (`safe-remove.ts:66`)
only trusts a count whose `snapshot_id` was the same before and after the read, which shrinks
the window to the gap between that read and the delete, and the read afterwards catches a
delete that did not take.

> [!warning] Contradiction
> [[playlist-scheduler-spec]] (section 6) presents the snapshot as a guard. Spotify's own
> reference and concepts pages, read on 2026-12-25, say a supplied `snapshot_id` is applied and
> merged, and that a request only fails when the snapshot is more than 20 changes old. We follow
> Spotify's description. The reference app also sends `positions` with the delete; the current
> reference page documents no such field for tracks, so we leave it out.

> [!question] Unverified
> None of this has been observed on a live playlist. "Delete-by-URI removes every copy" is the
> assumption the whole design is built on; it is the safe assumption (if Spotify removed only one
> copy, we would merely be more careful than needed), but it is still an assumption until tested.

## Why the spike rule judges the last completed day too

A spike alert fires when one day's follower gain is at least a multiple of the previous seven
days' average **and** at least a minimum number (defaults 5× and 100). The reference app judges
only the newest day, which is right for it: it reads followers once a day, so its newest day is
always complete.

We read followers on **every sync** ([[sync-engine]]), keeping one row per playlist per UTC day.
Just after 00:00 UTC the newest day is nearly empty, so under the reference rule yesterday's
real spike would vanish from the screen within minutes of midnight. `computeInsights`
(`utils/insights.ts:141`) therefore judges two days, each against the seven days before it, and
reports the larger (`largerSpike`, `utils/insights.ts:130`). A spike stays flagged until the end
of the following UTC day.

Two things are kept from the reference rule because they are what make it honest. The baseline
**excludes the day being judged**, or a big day would raise its own average and hide itself
(`findSpike`, `utils/insights.ts:107`). And a gain is only computed between **consecutive** days
(`dailyGain`, `utils/insights.ts:99`): after a gap, the difference covers several days and would
look like a spike that never happened. For the same reason the sync engine records *no reading*
when Spotify omits the follower count, rather than a zero.

## Alternatives considered

- **Keep `scheduled_tasks` and add a second table for adds.** Two tables for one placement means
  two rows that must agree on which track, where and when. One row cannot disagree with itself.
- **A Postgres enum for status.** We used `TEXT` plus a `CHECK` instead: adding a status later is
  a plain `ALTER`, and enum values can never be dropped.
- **Remove by position rather than by URI.** Would let us remove one specific copy. Spotify's
  current reference does not document positions for track removal, and positions are read from
  the latest version, so a shifted playlist would hit the wrong track.
- **Retry adds with a "is it already there?" check first.** Cannot tell *our* add from the
  curator adding the same track by hand a second earlier. The honest answer is to stop and say so.
- **Let the browser write jobs directly under RLS**, as the old `scheduleRemoval` did. Creating a
  job now needs Spotify (to confirm the track exists and fetch its real name), validation that
  must not be skippable, and a consistent "now". All of that belongs on the server; see
  [[the-two-write-paths]].

## Consequences

- A curator can end up with a job that needs them: `duplicate_found`, `not_found`,
  `removal_blocked`, `failed`. That is the design working. The UI's job is to say in plain words
  what happened and what to press.
- "Removed" always means *we looked and it is gone*, with one labelled exception: **Mark
  removed** only edits the job, and writes that on the row.
- Timing is to the minute, not the second.
- The rules live in one import-free file (`placement-logic.ts`), so the same code is checked by
  the frontend's unit tests and run by the edge functions.

Related: [[scheduling-and-the-worker]] · [[0004-spotify-first-db-second]] ·
[[0003-guardrails-in-code-not-prompt]] · [[sync-engine]]
