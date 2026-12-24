---
title: "0001 — Groq (Llama) over Gemini"
type: decision
tags: [ai, llm, provider, cost]
created: 2026-08-19
updated: 2026-08-19
status: active
decided: 2026-07-14
sources: []
code: [playlisting-backend/supabase/functions/ai-chat/index.ts]
---

# 0001 — Groq (Llama) over Gemini

**Status:** active · **Decided:** 2026-07-14

## Context

M4 needed an LLM with tool-calling support, and the budget was zero with ≤5 expected users.
The first build targeted Gemini.

## What forced the change

Gemini's free tier was **disabled on the account** — the college/organization Google account
returned `limit: 0` on every model. Not a quota that could be raised by waiting or by asking; the
tier simply wasn't available to that account.

## Decision

Use **Groq** with `llama-3.3-70b-versatile`, free tier.

- Groq's API is **OpenAI-compatible** (`/openai/v1/chat/completions`, `tools: [{type:"function"}]`,
  `choices[0].message.tool_calls` with JSON-string `arguments`). That matters more than the model
  choice: the OpenAI wire format is the de-facto standard, so this shape ports to most providers.
- The model is **env-driven**: `MODEL` reads the `GROQ_MODEL` secret (`ai-chat/index.ts:24`), so
  swapping models is a secret change, not a redeploy.

## Consequences

**Good.** Free, fast, works. The tool-use loop and every guardrail are provider-independent — they
would be identical on Claude or GPT.

**Bad.** The free tier's **12k TPM is shared across the whole organization, not per user**. This
is now the project's #1 scaling wall, and no amount of application-level cleverness removes it —
only reduces pressure on it. See [[token-economics]].

**Deferred.** Slice 4's screenshot→streams feature needs a **multimodal** model; Llama on Groq
won't do it. That slice will need a second provider or a provider switch.

## Why the swap stayed cheap

Provider choice is isolated behind two seams:

1. `/api/chat` (`app/api/chat/route.ts`) — the frontend knows nothing about who serves the model.
2. `callGroq` (`ai-chat/index.ts:464`) + the declaration format — the only provider-shaped code.

Moving to `claude-opus-5` later touches `callGroq` and the tool-declaration shape. Nothing in the
UI, the gates, or the tools changes. That seam was deliberate — see
[[0002-manual-loop-over-langchain]] for the same instinct applied to frameworks.

Related: [[token-economics]] · [[0005-mcp-deferred-to-m6]] · [[ai-chat-brain]]
