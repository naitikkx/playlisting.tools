---
title: "Playlist Scheduler: Core Functionalities"
type: source
tags: [scheduling, spotify, product, spec]
created: 2026-12-25
updated: 2026-12-25
raw: raw/playlist-scheduler-core-functionalities.md
author: unknown (dropped in by Naitik)
published: dated 25 December 2026 in its own preamble
ingested: 2026-12-25
---

# Source — Playlist Scheduler: Core Functionalities

**Raw:** `docs/raw/playlist-scheduler-core-functionalities.md` · 104 lines, ten numbered sections

## What it is

A plain-language description of what a small app called Playlist Scheduler does: *add a Spotify
track to your playlists at a chosen time and position, keep it there for a set duration, then
remove it automatically.* Its preamble is candid about its own limits: it was written **from a
read of the source code**, and "scheduling and removal have not been tested against a live
Spotify account". The code it describes is [[playlist-time-capsule-app]].

It is a description of behaviour, not a design document. It says *what* happens and almost never
*why*; the reasons on [[0007-placement-jobs-and-safe-removal]] are ours.

## What it describes

| § | Topic | The part that mattered to us |
| - | ----- | ---------------------------- |
| 1 | Spotify login | Four scopes including collaborative read; 30-day session; tokens kept server-side so jobs run while the user is away |
| 2 | Choosing a track | Paste a link or `spotify:track:` URI; show name and artists to confirm; one fixed error sentence for a bad link |
| 3 | Choosing playlists | Owned plus collaborative, searchable, multi-select; a warning (not a block) when the track is already there |
| 4 | Scheduling a placement | Per playlist: position (`top` or a number from 1), stay (minutes, hours or days, up to 3,650 days, default 7 days), add time. "Today" is due 30 seconds after submitting |
| 5 | Automatic adding | A job every minute; position past the end means the end; each job is claimed first; a failed add is **not retried** |
| 6 | Safe automatic removal | Count copies: none → Not found, one → remove, several → Duplicate found. Read again afterwards; errors are retried |
| 7 | Managing jobs | Latest 200, refresh every 30 s; Undo / Cancel / Mark removed / Clear finished and when each applies; ten statuses |
| 8 | Playlist insights | Followers, 7 and 30-day averages, 30-day change, 7-day growth %, days tracked; shown after 7 days; spike alerts at 5× and 100 |
| 9 | Appearance | Light and dark, starting dark, choice remembered |
| 10 | Data and access | Tables reachable only from the server; actions need a signed-in user and are limited to their own jobs; background job URLs need a secret |

## What it meant for this project

Measured against it, the app as it stood covered **no section in full**: seven in part, three not
at all (scheduled adding, the placement form, the light theme). The largest gap was the core
product itself. We could schedule a removal; we could not schedule a placement.

It also held a mirror to two weaknesses that had nothing to do with features. Section 10's three
sentences describe a posture we did not have: our edge functions trusted a `user_id` in the
request body, and our cron jobs carried the `service_role` key in committed SQL. Both are now
described on [[auth-flow]].

## Where we deliberately differ

- **Browser reads stay.** The spec has every table server-only. We kept reads on the browser
  through [[row-level-security]] and moved only writes to the server ([[the-two-write-paths]]):
  the read path was already safe, and it is why adding a read costs no backend work.
- **Followers are read on every sync, not once a day at 06:00 UTC.** That changes the spike rule;
  see [[0007-placement-jobs-and-safe-removal]].
- **A removal-only job exists.** The spec knows only placements. A curator also needs *"this
  track is already in; take it out on the 30th"*.
- **Cancelling a removal-only job never removes the track.** It was in the playlist before the
  job existed.
- **Clear finished does not sweep away problems by default.** The spec counts Failed, Not found,
  Removal blocked and Duplicate found as finished. They are, but clearing them hides something
  the curator may not have read, so that takes a deliberate tick.

## Where the source is wrong or unproven

> [!warning] Contradiction
> Section 6 says the playlist version sent with the removal is there "to guard against changes
> made in between". Spotify's documentation describes a supplied `snapshot_id` as applied and
> merged, not as a condition that makes the request fail. Recorded on
> [[0007-placement-jobs-and-safe-removal]].

- Section 7 lists **Removal blocked** as a status. In the code the spec was written from, nothing
  ever sets it (see [[playlist-time-capsule-app]]). We gave it a meaning: Spotify answered 401,
  403 or 404.
- Section 8 opens with *"Not currently visible in the app"*: the insights feature existed in that
  codebase with no page showing it. The numbers it lists are a specification of maths, not of a
  screen.
- By its own preamble, nothing in sections 5 and 6 was verified against real Spotify.

Related: [[playlist-time-capsule-app]] · [[scheduling-and-the-worker]] ·
[[0007-placement-jobs-and-safe-removal]] · [[auth-flow]]
