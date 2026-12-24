---
title: The Manual Tool-Use Loop
type: concept
tags: [ai, llm, tool-use, groq]
created: 2026-08-19
updated: 2026-08-19
sources: []
code: [playlisting-backend/supabase/functions/ai-chat/index.ts]
---

# The Manual Tool-Use Loop

## The idea

An LLM can only emit text. It cannot call a database, hit Spotify, or read a follower count.
**Tool use** (a.k.a. function calling) is the protocol that bridges that gap, and the crucial
thing to internalize is that *the model never executes anything.*

You send the model a list of tool declarations — name, description, JSON-schema parameters. If it
decides a tool would help, instead of prose it returns a structured `tool_calls` array: *"call
`get_follower_stats` with `{playlist_id: "abc"}`."* That's a **request**, not an action. Your code
decides whether to honor it, runs your own function, and sends the result back as a new message.
The model reads the result and either answers or asks for another tool.

That back-and-forth is the loop:

```
user question
   └→ model → "call tool X"     (a request; nothing has happened)
        └→ OUR code runs X       (the only place anything real occurs)
             └→ result appended as {role:"tool"}
                  └→ model → another tool call, or the final answer
```

Every turn resends the whole conversation — the model is stateless, so the growing `messages`
array *is* the memory. This is also why the loop gets expensive fast; see [[token-economics]].

## Why we wrote the loop by hand

Frameworks (LangChain and friends) hide this loop behind an agent abstraction. We rejected that —
see [[0002-manual-loop-over-langchain]]. The short version: our toolset is fixed and small, and
we need to **interrupt the loop mid-flight** to insert a human confirmation. That interruption is
the product's central safety property, and it's precisely what an agent abstraction makes awkward.

Written by hand, the loop is about 60 lines and we control every step of it.

## Where it lives in our code

All of it is `playlisting-backend/supabase/functions/ai-chat/index.ts`:

| Piece | Location |
| ----- | -------- |
| The loop | `index.ts:523` — `for (let step = 0; step < MAX_STEPS; step++)` |
| The provider call | `callGroq()` at `index.ts:464` — OpenAI-compatible Groq endpoint |
| Tool declarations sent to the model | `GROQ_TOOLS` at `index.ts:419` — read tools + gated writes |
| Name → function dispatch | `REGISTRY` at `index.ts:418` |
| Tool result appended | `index.ts:568` — `{role:"tool", tool_call_id, content}` |
| Exit: model answered in prose | `index.ts:573` |

**Three details worth understanding, because each one came from a real failure:**

1. **`MAX_STEPS = 8`** (`index.ts:521`). Without a ceiling a confused model loops forever, burning
   tokens. With a naive ceiling the user gets a canned "I failed" message. So on exhaustion we make
   one final call with `withTools = false` (`index.ts:589`) — stripped of tools, the model *must*
   answer in prose, and it explains what it actually found. A dead end becomes an explanation.

2. **`arguments` arrives as a JSON string**, not an object (`index.ts:538`), and a model can emit
   malformed JSON. The `try/catch` there degrades to empty args rather than crashing the request.

3. **Tool errors are fed back to the model, not thrown** (`index.ts:568`). If a tool fails or a
   playlist id is bogus, the error becomes a tool result. The model reads *"No playlist has id
   'Anime Music'"* and self-corrects on the next step. **Errors are conversation, not exceptions** —
   this is what turns a brittle chain into something that recovers.

## The property that makes it safe

The model never touches Spotify or Postgres. It picks a name from a list we wrote and hands us
arguments we validate. The entire attack surface is the tool set — which is why the tools are
narrow by construction (`remove_track` removes exactly one track; there is no `remove_all`).
See [[0003-guardrails-in-code-not-prompt]] and [[confirmation-gate]].

Related: [[confirmation-gate]] · [[token-economics]] · [[ai-chat-brain]]
