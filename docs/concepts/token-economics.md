---
title: Token Economics and Rate Limits
type: concept
tags: [ai, llm, cost, scaling, groq]
created: 2026-08-19
updated: 2026-08-19
sources: []
code: [playlisting-backend/supabase/functions/ai-chat/index.ts, playlisting-backend/supabase/migrations/008_token_usage.sql]
---

# Token Economics and Rate Limits

## Why this is an architecture concern, not an ops detail

LLMs are billed and rate-limited by **token** — roughly ¾ of a word, counted across *both* what
you send and what comes back. In a [[manual-tool-use-loop]] this compounds badly, because the
model is stateless: every step resends the entire conversation *plus* every tool result so far.

A four-step loop doesn't cost 4 × one message. It costs something closer to the sum of a growing
prefix — the transcript is re-billed each step. **The cost of an agent turn is driven by the
number of loop steps and the size of tool results, not by the user's question.** Both are things
we control in code.

## The lever: return answers, not data

The discipline throughout `ai-chat/index.ts` is that **tools return small, computed results — the
database does the filtering and the math.** Never dump rows and let the model reduce them.

Compare two ways to answer *"which playlist grew best this month?"*:

| Approach | Tokens | Failure mode |
| -------- | ------ | ------------ |
| Return 30 days × N playlists of raw snapshot rows | thousands | model does arithmetic — badly |
| Return one row per playlist with `follower_change_30d` precomputed | dozens | none |

`listPlaylistsOverview` (`ai-chat/index.ts:49`) takes the second path: it fetches snapshots,
computes the deltas and percentages in TypeScript, sorts, and hands the model a tiny table. Two
wins at once — 50× fewer tokens, **and** the numbers are right, because Postgres and JS do
arithmetic and language models approximate it.

Every read tool caps its output too (`Math.min(a.limit ?? 50, 100)`), so no single call can blow
up the context.

## The wall we actually hit

Groq's free tier is **12,000 tokens per minute — shared across the entire organization, not per
user.** Every user of this app draws from one bucket. That makes the ceiling small and *shared*:
two people chatting at once can rate-limit each other.

This is the #1 scaling constraint on the AI feature, and notably **it is not a limit our code can
optimize away** — only reduce pressure on. Mitigations in place:

| Mitigation | Location |
| ---------- | -------- |
| 429 backoff honoring Groq's `retry-after` | `ai-chat/index.ts:451` (`retryDelayMs`), retried at `index.ts:465` |
| Bounded retries, then a calm user-facing message | `index.ts:442` — `RateLimitError` |
| Hard cap on loop steps | `index.ts:521` — `MAX_STEPS = 8` |
| Final wrap-up call sent **without** tool declarations | `index.ts:589` — cheaper and forces prose |

That last one is a nice trick: tool declarations are resent on every call and cost real tokens,
so the final "just answer" step drops them.

## Measure before optimizing

Every turn's usage is logged per user to `token_usage` (`ai-chat/index.ts:611`, table in
`migrations/008_token_usage.sql:9`). This was built in Slice 1, **before** there was a cost
problem — which is the point: when the bill or the rate limit becomes a question, the answer is
already recorded rather than guessed at.

## The two ways out

1. **The token diet** — a `resolve` tool that turns a name into `{playlist_id, track_ids}` in one
   fuzzy SQL call, so a removal takes ~2 model calls instead of 3–4. Fewer steps is the only real
   lever on a loop's cost, and it makes every pricing tier stretch further.
2. **Move the bucket** — [[0005-mcp-deferred-to-m6]]. If users drive our tools with *their own*
   LLM, inference cost and rate limits move to their account: 100 users become 100 rate buckets
   instead of 100 users sharing ours.

Related: [[manual-tool-use-loop]] · [[0001-groq-over-gemini]] · [[0005-mcp-deferred-to-m6]]
