---
title: "0005 — MCP / BYO-LLM deferred to M6"
type: decision
tags: [ai, mcp, scaling, strategy, cost]
created: 2026-08-19
updated: 2026-08-19
status: proposed
decided: 2026-07
sources: []
code: []
---

# 0005 — MCP / BYO-LLM deferred to M6

**Status:** proposed (not built) · *Strategy note, recorded so the reasoning isn't lost.*

## Context

Two costs scale with users and neither is under our control:

1. **Inference cost** — every conversation is billed to us.
2. **Rate limits** — Groq's free tier is 12k TPM **shared org-wide**, so users contend with each
   other. See [[token-economics]].

## The idea: invert who pays

Publish our tool surface as a **remote MCP server** (Model Context Protocol — a standard letting
an LLM client discover and call external tools). Then a curator points *their own* Claude at our
server and drives the app from there.

The economics invert completely:

| | In-app chat | BYO-LLM via MCP |
| - | ----------- | --------------- |
| Who pays for inference | us | the user |
| Rate limit bucket | one, shared by everyone | one per user |
| Model quality | whatever we can afford | whatever they pay for |
| Marginal cost per user | real | ~zero |

**100 users become 100 rate buckets instead of 100 users sharing ours.** No amount of prompt
optimization achieves that.

## Decision

**Defer to M6, and offer it *alongside* in-app chat, never instead of it.**

Both, because they serve different people: BYO-LLM requires already having Claude and knowing what
MCP is. In-app chat is the product for everyone else, and it's where our UX lives — the
[[confirmation-gate]] card is *our* interface, not something we can guarantee inside someone
else's client.

**Deferred, because M6 is when the shape stops being speculative.** M6 adds a Telegram bot — a
second client on the same action layer. Building for two clients teaches what a client-agnostic
tool surface must actually look like; MCP would be the third. Extracting that abstraction now,
from a sample size of one, would be guessing.

## The security question this raises

Our gates currently work because **we own the UI that renders the confirmation card**. Inside
someone else's MCP client we don't control the display. So a gated tool must return its proposal
in a form any client renders sanely, and the "confirm" step needs a design that doesn't assume our
React component. This is the open design problem to solve before shipping MCP — record it here so
it isn't discovered late.

## Cheaper cousin

Let users paste their own provider API key. Keeps our UI and gates intact, moves inference cost to
them, requires no OAuth or MCP work. Strictly less elegant, dramatically less effort — and it
tests whether users actually want to pay for their own inference before we build the full thing.

Related: [[token-economics]] · [[0001-groq-over-gemini]] · [[confirmation-gate]]
