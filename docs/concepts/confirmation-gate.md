---
title: The Confirmation Gate
type: concept
tags: [ai, safety, guardrails, tool-use]
created: 2026-08-19
updated: 2026-08-19
sources: []
code: [playlisting-backend/supabase/functions/ai-chat/index.ts, playlisting-frontend/components/ChatBotPanel.tsx]
---

# The Confirmation Gate

> The single most important safety mechanism in this project. If you understand one page in this
> vault, make it this one.

## The problem it solves

Give an LLM a `remove_track` tool and you have handed a probabilistic text generator the ability
to delete a curator's music. It will be right almost every time. "Almost" is doing catastrophic
work in that sentence: a misheard song title, a hallucinated id, a prompt-injected playlist
description, and tracks are gone from a real playlist that real people follow.

The tempting fix is to write *"always ask the user before deleting"* into the system prompt. **This
does not work**, and understanding why is the whole lesson: the system prompt is a *suggestion* to
the same stochastic process you're trying to constrain. Asking the model to police itself means
your safety property has the reliability of the thing it's guarding. See
[[0003-guardrails-in-code-not-prompt]].

## The mechanism

Split "decide" from "execute", and put a human in the seam.

```
model: "call remove_track(playlist_id, track_id)"
   │
   │  ← a REQUEST. Nothing has happened.
   ▼
gate (our code)  ─── verifies ownership + track really in playlist
   │
   ├─ invalid → {error} back to the model, loop continues, it self-corrects
   │
   └─ valid → returns a pending_action DESCRIBING the change
              and HALTS the loop. Still nothing has happened.
                 │
                 ▼
        UI renders a Confirm / Cancel card
                 │
                 └─ human clicks Confirm
                       │
                       ▼
              the ordinary M2 code path runs the removal
              (the same function the manual UI button calls)
```

The gated tool **has no code path that mutates anything.** It cannot fire the write even if the
model insists, because the ability was never wired to it. Authorization comes from a click, never
from a token.

## Why the gate re-verifies

`gateRemoveTrack` re-checks ownership itself rather than trusting what the model passed
(`ai-chat/index.ts:294`). Two reasons:

1. Edge functions run under `service_role`, which **bypasses RLS** — nothing else is checking.
   See [[row-level-security]].
2. **The confirmation card must show the truth.** The gate looks up the real playlist name and
   track label from the database and puts *those* in the `pending_action`
   (`ai-chat/index.ts:315`). If the card rendered the model's claim, a confused model could ask
   *"Remove 'Song A' from 'Chill Vibes'?"* while the ids underneath point at something else — a
   human would confirm a lie. **Never let the model narrate its own action to the user.**

A subtle third property: an invalid request returns `{error}` instead of halting, so the model
gets to fix its own mistake and the user never sees the stumble.

## Where it lives in our code

**Backend** — `playlisting-backend/supabase/functions/ai-chat/index.ts`:

| Piece | Location |
| ----- | -------- |
| The gate function | `index.ts:294` — `gateRemoveTrack` |
| Gate registry (which tools are gated) | `index.ts:329` — `GATES` |
| Loop checks gate before dispatch | `index.ts:545` |
| Halt + return the pending action | `index.ts:553-555` |

**Frontend** — `playlisting-frontend/components/ChatBotPanel.tsx`:

| Piece | Location |
| ----- | -------- |
| Shape of the proposal | `ChatBotPanel.tsx:18` — `interface PendingAction` |
| Response carries a proposal → render a card, run nothing | `ChatBotPanel.tsx:84` |
| The card UI | `ChatBotPanel.tsx:195` |
| Confirm → the real write | `ChatBotPanel.tsx:121` — `await removeTrack(...)` |
| Refresh every panel afterward | `ChatBotPanel.tsx:131` — `bumpDataVersion()` |

Note what `ChatBotPanel.tsx:121` calls: `removeTrack` from `utils/actions.ts` — the **exact
function the manual remove button calls**. The AI path and the manual path converge on one
primitive. That's [[the-action-layer]] paying off: a new interface didn't need a new write path,
so it couldn't introduce a new write bug.

## The tiering principle

Not every write deserves a gate — a confirmation on everything trains users to click through
confirmations, which is worse than none. The rule is **match the guard to the blast radius**:

| Risk | Guard | Example |
| ---- | ----- | ------- |
| Catastrophic + irreversible | **The tool doesn't exist** | delete a playlist |
| Destructive + auditable | Confirm + `track_history` | `remove_track` |
| Destructive + snapshotable | Confirm + real undo | `shuffle_playlist` |
| Low-risk + reversible | Just do it | reschedule, cancel |

The first row is the one people forget: the strongest guardrail available is **not building the
tool**. A capability that doesn't exist cannot be misused, jailbroken, or bugged.

Related: [[manual-tool-use-loop]] · [[0003-guardrails-in-code-not-prompt]] · [[the-action-layer]]
