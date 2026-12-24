---
title: Scheduling and the Worker
type: system
tags: [backend, cron, scheduling, postgres, spotify]
created: 2026-08-19
updated: 2026-12-25
sources: [playlist-scheduler-spec, playlist-time-capsule-app]
code: [playlisting-backend/supabase/migrations/009_placement_jobs.sql, playlisting-backend/supabase/functions/run-placement-jobs/index.ts, playlisting-backend/supabase/functions/placements/index.ts, playlisting-backend/supabase/functions/_shared/placement-logic.ts, playlisting-backend/supabase/functions/_shared/safe-remove.ts, playlisting-backend/supabase/functions/_shared/jobs.ts, playlisting-frontend/utils/placements.ts]
---

# Scheduling and the Worker

The feature that sells the product: *"put this song at the top on Friday, keep it for 30 days,
then take it off."* Curators sell time-limited placements, and remembering to add and remove
tracks by hand is exactly the chore they'd pay to avoid.

## The model: a promise and a worker

Scheduling is split in two, and keeping the halves separate is the whole design.

**The promise** is one row in `placement_jobs` (`009_placement_jobs.sql:25`, `CREATE TABLE`).
Writing it changes nothing on Spotify. It says what *should* happen, and when.

**The worker** is `run-placement-jobs`, called every minute by pg_cron. It looks for promises
that have come due and keeps them.

Why not a timer? Because a promise in Postgres survives deploys and outages, can be listed and
cancelled by the UI and read by the AI, and is caught up on after downtime (the question is
`add_at <= now()`, never `== now()`). This is the "outbox" pattern: **write the intent durably,
execute it asynchronously.** The [[confirmation-gate]] is the same shape with a human click as the
trigger instead of a clock.

## One row follows a track through its whole stay

The earlier design (`scheduled_tasks`) could only say *"remove at time X"*. A job now covers the
full life of a placement, so its status is a small state machine:

```
scheduled ──▶ adding ──▶ in_playlist ──▶ removing ──▶ removed
    │            │            │              │
    ▼            ▼            ▼              ├──▶ not_found        (0 copies: nothing to do)
cancelled      failed    (cancel = remove    ├──▶ duplicate_found  (2+ copies: hands off)
                           it now)           ├──▶ removal_blocked  (Spotify says 401/403/404)
                                             └──▶ failed           (deleted, but still there)
```

Two kinds of job share the table. A **placement** (`kind = 'placement'`) starts at `scheduled`
and carries a `position` and `stay_minutes`. A **removal** (`kind = 'removal'`) is for a track
that is already in the playlist: it is born `in_playlist` with only a `remove_at`.

Three conventions worth knowing before reading the code:

- **`position` is stored the way Spotify counts** (0 = top). People count from 1, so the
  function's API takes `"top"` or `1, 2, 3…` and `parsePosition` converts. A position past the end
  is clamped at add time by `clampPosition` (`placement-logic.ts:198`).
- **"Now" means 30 seconds from now.** `NOW_DELAY_MS` (`placement-logic.ts:19`) is the Undo
  window: the job exists but is not due yet, so cancelling it costs nothing.
- **The stay counts from the real add time.** `remove_at` is an estimate until the track is
  added; then the worker rewrites it as `added_at + stay_minutes` (`run-placement-jobs/index.ts:170`,
  `removalTime`). A late worker therefore never shortens a paid placement.

## Claiming: how two overlapping runs avoid doing the same job

A run that is still busy when the next minute starts would, with a plain `SELECT`, pick up the
same due jobs as its successor, and a track would be added twice. So "find a due job" and "mark it
mine" are one statement: `claim_due_adds` (`009_placement_jobs.sql:116`) is an `UPDATE … WHERE id
IN (SELECT … FOR UPDATE SKIP LOCKED) RETURNING *`. `FOR UPDATE` locks the row it picked;
`SKIP LOCKED` makes the other run pass over it instead of waiting.

The worker claims **one job at a time** inside `drain` (`run-placement-jobs/index.ts:76`), not a
batch: a claimed job is invisible to every other run, so claiming ten and dying on the first would
strand nine.

Every later write checks that the job is still the one we claimed. `settleJob` (`jobs.ts:48`)
updates only `WHERE status = <what we hold> AND claimed_at = <what we hold>`; the user-facing
`updateIfUnchanged` (`placements/index.ts:123`) does the same on status and answers **409** when
the job has moved on. Neither side can overwrite the other.

## What one run does

`run` (`run-placement-jobs/index.ts:57`) does three things, in this order:

1. **Recover** (`recoverStuckJobs`, `:109`). A job claimed more than 10 minutes ago belongs to a
   run that died. A stuck *add* becomes `failed`; a stuck *removal* goes back to `in_playlist`.
   The asymmetry is deliberate, see [[0007-placement-jobs-and-safe-removal]].
2. **Adds** (`addTrack`, `:133`). Read the playlist length, clamp the position, `POST /items`,
   mark `in_playlist`, then mirror the change in our tables through `recordAdd`
   ([[0004-spotify-first-db-second]]).
3. **Removals**, through `runRemoval` (`jobs.ts:73`) and safe removal, below.

Adds stop being started after 50 seconds and removals after 95 (`ADDS_UNTIL_MS`, `:35`), so a
large batch of adds cannot crowd out removals and the function is never cut off mid-job by the
platform's time limit. pg_net hangs up after two seconds; `EdgeRuntime.waitUntil` (`:48`) lets
the work finish anyway.

## Safe removal

Spotify's delete-by-URI takes **every** copy of a track. If the curator added the same song again
on purpose, a plain delete would take that copy too. So `safeRemove` (`safe-remove.ts:93`) looks
before it acts and again afterwards:

```
read the playlist, count copies ─▶ 0  → not_found        playlist untouched
                                 ─▶ 2+ → duplicate_found  playlist untouched
                                 ─▶ 1  → DELETE → read again ─▶ gone  → removed
                                                             ─▶ still there → failed
```

The count has to belong to *one* version of the playlist, and a long playlist takes several
requests to read. `countCopies` (`safe-remove.ts:66`) notes the `snapshot_id` before and after
the count and repeats (up to three times) until they match. The decision itself is the pure
function `decideRemoval` (`placement-logic.ts:207`).

A Spotify error during removal is sorted by `classifyRemovalError` (`placement-logic.ts:217`):
401, 403 and 404 mean only the user can fix it (`removal_blocked`); anything else puts the job
back to `in_playlist`, still due, for the next run. The claim query skips a job claimed in the
last 45 seconds so one run does not hammer the same failing job.

One subtle case: Spotify accepts the delete but the confirming read fails. The job records
`delete_accepted` and retries; when the next run finds zero copies, `runRemoval` reads that as
*removed*, not as a puzzling *not found* (`jobs.ts:90`, `confirmed`).

## What the user can do, and where the rules live

`placements` is the only door for user actions (`ACTIONS`, `placements/index.ts:85`): create,
create a removal, undo, cancel, mark removed, change the removal time, clear finished, dismiss
one. It identifies the caller from their JWT and checks every job and playlist is theirs
([[auth-flow]]), because its database key bypasses [[row-level-security]].

Which button works when is decided by three pure functions in `placement-logic.ts`:

| Rule | Function | Meaning |
| ---- | -------- | ------- |
| Undo | `canUndo` (`:226`) | Still `scheduled`, and it was due within a minute of being created |
| Cancel | `cancelMode` (`:243`) | `scheduled` → just drop it. In the playlist → remove it now by the safe route. A removal-only job is always just dropped: that track was there before the job existed |
| Mark removed | `canMarkRemoved` (`:259`) | `failed` or `removing` only; edits the job row and says so on it. Spotify is not checked |

The browser keeps a copy of those three rules in `utils/placements.ts` (`canUndo`, `:99`) **only
to decide what to draw**. The server decides again on every request. The file that holds the
rules has no imports, which is what lets both Deno and the frontend's Vitest run load it.

Reading is the other half of [[the-two-write-paths]]: `fetchJobs` (`utils/placements.ts:173`)
queries `placement_jobs` straight from the browser, and RLS limits it to the caller's rows. It
merges the latest 200 jobs with *every* job still in flight, so an old placement that is still
in its playlist can never scroll off the list and take its Cancel button with it.

## Timing is approximate, by construction

A job runs at the first minute tick after it is due, plus Spotify's response time. The design
never promises more, and nothing depends on more.

> [!question] Unverified
> Two facts this page leans on come from Spotify's documentation and a fake Spotify in local
> checks, not from a live playlist: that delete-by-URI removes every copy, and that a stale
> `snapshot_id` is merged rather than refused. See [[0007-placement-jobs-and-safe-removal]].

## The retired worker

`run-scheduled-tasks` and the `scheduled_tasks` table are the earlier design. Migration `009`
copies each old row into `placement_jobs` exactly once (`migrated_at`,
`009_placement_jobs.sql:195`) and the old function skips copied rows. It matters that the two
never both act: the old worker deletes every copy of a track without counting.

Related: [[0007-placement-jobs-and-safe-removal]] · [[the-action-layer]] ·
[[row-level-security]] · [[sync-engine]] · [[edge-functions]]
