---
title: "0002 — A hand-written tool loop, not LangChain"
type: decision
tags: [ai, architecture, dependencies]
created: 2026-08-19
updated: 2026-08-19
status: active
decided: 2026-07-14
sources: []
code: [playlisting-backend/supabase/functions/ai-chat/index.ts]
---

# 0002 — A hand-written tool loop, not LangChain

**Status:** active · **Decided:** 2026-07-14

## Context

The obvious way to build an LLM agent is to reach for a framework — LangChain, LlamaIndex, the
Vercel AI SDK. They ship the tool-calling loop, retries, and streaming so you don't write them.

## Decision

Write the loop by hand — roughly 60 lines in `ai-chat/index.ts:523`.

## Why

**1. We must interrupt the loop mid-flight.** The [[confirmation-gate]] requires stopping between
*"the model asked for a write"* and *"the write happens"*, returning a proposal to the UI, and
resuming only after a human clicks. Frameworks are built to *complete* the loop; suspending one
midway and handing control to a React component fights the abstraction.

**2. The toolset is fixed and small.** Frameworks earn their weight when tools are dynamic or
numerous. Ours is a hard-coded list we wrote — the flexibility is unused, the indirection isn't.

**3. Every recovery behavior is bespoke anyway.** Look at what the loop actually does: tool errors
become conversation instead of exceptions (`index.ts:568`), step exhaustion triggers a tool-free
wrap-up call (`index.ts:589`), 429s back off using Groq's own `retry-after`
(`index.ts:451`). Each came from a specific observed failure. Framework defaults wouldn't have
produced them; we'd have written them as overrides.

**4. Deno edge functions.** Fewer, smaller dependencies means faster cold starts and less
supply-chain surface. Our only import is `@supabase/supabase-js`.

**5. Understanding is a project goal.** This codebase is also a teaching artifact
(`ROADMAP.md` teaching protocol). A hidden loop teaches nothing; a visible one teaches exactly how
LLM tool use works — see [[manual-tool-use-loop]].

## Consequences

**Good.** Total control over interruption, retries, and errors. Trivial to trace (per-step tool
logging). Provider swap is one function. Nothing hidden.

**Bad.** We maintain it ourselves: streaming, parallel tool calls, and any future
multi-turn planning are ours to write. Streaming in particular is still outstanding.

**Revisit if** the tool count grows past ~25, or we need genuinely dynamic tool registration
(e.g. per-user MCP tools — [[0005-mcp-deferred-to-m6]]).

Related: [[manual-tool-use-loop]] · [[confirmation-gate]] · [[0001-groq-over-gemini]]
