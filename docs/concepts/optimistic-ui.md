---
title: Optimistic UI and Rollback
type: concept
tags: [frontend, ux, react, state]
created: 2026-08-19
updated: 2026-08-19
sources: []
code: [playlisting-frontend/components/ActiveTracklist.tsx, playlisting-frontend/stores/uiStore.ts]
---

# Optimistic UI and Rollback

## The idea

A remove-track click crosses the Atlantic twice: browser → our API route → edge function →
Spotify → back. That's 300–800ms during which a pessimistic UI shows a spinner and the app feels
sluggish.

**Optimistic UI** flips the default: assume success. Update local state *immediately*, fire the
request in the background, and only if it fails put things back. The bet is sound because these
requests succeed ~99% of the time — you're optimizing for the common case and paying for the rare
one with a rollback.

The non-negotiable half is that rollback. Optimistic-without-rollback is just lying to the user:
the track vanishes from their screen, the request 500s, and they believe a change happened that
never did. **Every optimistic update needs a saved previous state and a `catch` that restores it.**

## Where it lives in our code

`playlisting-frontend/components/ActiveTracklist.tsx`:

```ts
const prev = detail;                    // ActiveTracklist.tsx:86 — snapshot FIRST
setDetail({ ...detail, tracks: detail.tracks.filter((r) => r.track.id !== trackId) });
try {
  await removeTrack(detail.id, trackId);
  bumpDataVersion();                    // :94 — tell every other panel to refetch
} catch (err) {
  setDetail(prev);                      // :96 — rollback: the removal didn't stick
  setActionError(err instanceof Error ? err.message : "Remove failed");
}
```
The pattern is three lines and one discipline: **capture `prev` before the mutation, not inside
the `catch`** — by then the state you wanted is already gone.

## The counterpart: `dataVersion`

Optimistic updates fix *one* component's view. But removing a track should also refresh the
history panel, the analytics charts, and the schedules list — none of which know a click happened.

The signal is a counter in the Zustand store (`stores/uiStore.ts:45`, `bumpDataVersion`). Every
panel lists `dataVersion` in its fetch effect's dependency array, so bumping it re-runs all of
them. One integer, one line after each write, every panel current.

Its real elegance is what it makes cheap later: **M5's realtime sync doesn't need new plumbing.**
A Supabase WebSocket event just calls `bumpDataVersion()` and the entire UI reconciles. The
refresh mechanism was built once and works regardless of what triggered the change — a local
click, another browser tab, the cron sync, or the scheduled-task worker.

Note the division of labor: optimistic update = *instant feedback for the actor*.
`bumpDataVersion` = *eventual consistency for everything else*. Both are needed; neither replaces
the other.

Related: [[the-action-layer]] · [[confirmation-gate]]
