---
title: Row-Level Security
type: concept
tags: [database, security, supabase, postgres]
created: 2026-08-19
updated: 2026-08-19
sources: []
code: [playlisting-backend/supabase/schema.sql, playlisting-frontend/utils/supabase/queries.ts]
---

# Row-Level Security

## The idea

Normally an app protects data in application code: the server checks who you are, then adds
`WHERE user_id = $1` to the query. The database is trusted and dumb — it hands over whatever it's
asked for. One forgotten `WHERE` clause is a data breach.

**Row-Level Security (RLS)** moves the check into Postgres itself. Each table gets policies —
rules evaluated per row, per query — and the database refuses to return rows that fail them.
The classic policy is `auth.uid() = user_id`: *you may see a row only if you are its owner.*
Forget the `WHERE` and you get zero rows, not everyone's rows. **The failure mode becomes empty
instead of catastrophic.**

The magic ingredient is `auth.uid()`. Supabase issues every logged-in user a JWT; when the browser
sends a query with that token, Postgres can read the user's id out of it. So the database knows
who is asking without the app telling it.

## Why this project needs it

It lets the **browser query the database directly** and safely. Without RLS, every read would need
a server route to attach a `user_id` filter — a whole API layer whose only job is bolting a
`WHERE` clause onto SQL. With RLS the client holds a Supabase client, asks for `playlists`, and
gets back exactly its own.

That's the load-bearing simplification in the read path. It's why `utils/supabase/queries.ts` is
361 lines of plain queries and there is no `/api/playlists` route.

## Where it lives in our code

- **The policies**: `playlisting-backend/supabase/schema.sql` — 19 `CREATE POLICY` statements,
  four per table (select/insert/update/delete). `playlists` is guarded directly by
  `auth.uid() = user_id`; `playlist_tracks` has no `user_id` column of its own, so its policies
  guard via a subquery through the parent playlist (`schema.sql:190`).
- **The consumer**: `playlisting-frontend/utils/supabase/queries.ts:1-7` states the contract in a
  header comment — *"We never hand-filter by user_id — the database enforces it."* Every function
  there runs in the browser under the user's session.
- **`tracks` is deliberately global** (`schema.sql:173`): any authenticated user may read any
  track row. Track metadata isn't private — a song's title and artist are the same for everyone —
  and sharing the table means one row per track instead of one per user per track.

## The escape hatch, and its cost

The `service_role` key **bypasses RLS entirely**. Edge functions use it because they act on behalf
of a user who isn't "logged in" to that request — the cron sync has no session at all.

The price: inside an edge function the database will no longer protect you, so **you must filter
by `user_id` by hand, every single time.** That's why `ai-chat/index.ts` threads `userId` through
every tool and re-checks ownership in `isOwned()` (`ai-chat/index.ts:35`) — see
[[confirmation-gate]] for why a gated write re-verifies even after the model claims ownership.

Two rules follow, and they're inverses of each other:
- **Browser code**: never filter by `user_id` (RLS does it; hand-filtering hides bugs).
- **Edge functions**: always filter by `user_id` (nothing else will).

Related: [[edge-functions]] · [[the-two-write-paths]] · [[0004-spotify-first-db-second]]
