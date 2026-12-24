---
title: The AI Chat Brain
type: system
tags: [ai, backend, architecture, groq]
created: 2026-08-19
updated: 2026-12-25
sources: []
code: [playlisting-backend/supabase/functions/ai-chat/index.ts, playlisting-frontend/app/api/chat/route.ts, playlisting-frontend/components/ChatBotPanel.tsx]
---

# The AI Chat Brain

`ai-chat/index.ts` — 618 lines, the conversational interface over [[the-action-layer]]. The
*concept* of the loop is [[manual-tool-use-loop]]; the *safety mechanism* is
[[confirmation-gate]]. This page is the request path end to end.

## One round trip

```
ChatBotPanel.send()                      ChatBotPanel.tsx
   └─POST /api/chat {messages}
        └─ getUser() → forwards the JWT   api/chat/route.ts:20
             └─POST ai-chat {messages}   (requireUser verifies the caller)
                  ├─ system prompt + transcript                index.ts:424
                  └─ loop, ≤8 steps:                           index.ts:523
                       ├─ callGroq(messages, tools)            index.ts:464
                       ├─ tool_calls? → gate or handler
                       │    ├─ gated + valid → HALT, return pending_action
                       │    └─ read tool → result appended, loop again
                       └─ prose? → return {reply, tokens}
```

The frontend never learns which provider served the answer, and the edge function never parses a
cookie. Each layer knows exactly one thing the others don't.

## What the response can be

Only three shapes, which is what keeps `ChatBotPanel` simple:

| Response | Meaning | UI |
| -------- | ------- | -- |
| `{reply}` | The model answered | Render text |
| `{pending_action}` | A write is proposed, nothing done | Confirm/Cancel card (`ChatBotPanel.tsx:84`) |
| `{error}` | Something broke | Warning bubble |

## The tool surface

**8 read tools** (`index.ts:351`, `TOOLS`) — every one returns a small *computed* result, never
raw rows; see [[token-economics]]. **1 gated write** (`index.ts:329`, `GATES`) — `remove_track`.

The registries are just `name → function` maps built from those arrays
(`REGISTRY` at `:418`, `GATE_REGISTRY` at `:344`), and `GROQ_TOOLS` at `:419` is the merged list
sent to the model. Adding a tool = appending one object with its declaration and handler. The loop
never changes.

## Hardening, and the failure each fix came from

Every one of these exists because something actually went wrong:

| Behavior | Location | Why |
| -------- | -------- | --- |
| 429 backoff honoring `retry-after` | `:451`, `:465` | 12k TPM shared org-wide; one loop can exceed it alone |
| Rate-limit surfaced as a calm message | `:442` `RateLimitError` | Users saw "Internal error" for a routine free-tier limit |
| Tool-free wrap-up on step exhaustion | `:589` | Canned "I failed" replaced by the model explaining what it found |
| Per-step tool tracing | `:541` `console.log` | Non-convergence was invisible in logs |
| Granular gate errors | `:305-306` | A bad id used to report "you don't own it" — telling a user they don't own their own playlist |
| `find_track_in_playlists` returns ids | `:221` | The model was guessing ids it had never been given |

The last two are the same lesson from opposite ends: **when a model misbehaves, first check
whether your tools gave it what it needed, and whether your error messages told it the truth.**
Both of those looked like model failures and were interface failures.

## Identity, and why it's threaded manually

Edge functions run under `service_role`, which **bypasses RLS**. So every tool takes `userId` as
its second parameter and filters explicitly; `isOwned` (`:35`) is the shared ownership check.
There is no ambient "current user" here — the discipline is manual, and
[[row-level-security]] explains why the same code in the browser would be wrong.

## Configuration

| Secret | Purpose |
| ------ | ------- |
| `GROQ_API_KEY` | Provider auth |
| `GROQ_MODEL` | Model override; default `llama-3.3-70b-versatile` (`:24`) — swap without redeploy |

Verified live 2026-08-19: an unauthenticated call reaches our own body-validation error, which
sits *after* the `GROQ_API_KEY` check — so the function is deployed and its secret is set.

Related: [[manual-tool-use-loop]] · [[confirmation-gate]] · [[token-economics]] · [[the-action-layer]]
