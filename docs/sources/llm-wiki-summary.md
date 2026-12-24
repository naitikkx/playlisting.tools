---
title: "LLM Wiki (karpathy)"
type: source
tags: [knowledge-management, llm, methodology]
created: 2026-08-19
updated: 2026-08-19
raw: raw/llm-wiki.md
author: Andrej Karpathy
published: gist, clipped 2026-07-25
ingested: 2026-08-19
---

# Source — LLM Wiki (karpathy)

**Raw:** `docs/raw/llm-wiki.md` · Gist, clipped 2026-07-25

## What it argues

Most LLM-plus-documents setups are RAG: upload files, retrieve chunks at query time, generate an
answer. It works, but **nothing accumulates**. Ask a question needing five documents synthesized
and the model re-does that synthesis from scratch, every time, forever.

The alternative: have the LLM **incrementally build and maintain a persistent wiki** between you
and the raw sources. A new source isn't just indexed — it's read, extracted, and *integrated*:
entity pages updated, summaries revised, contradictions with older claims flagged. Knowledge is
compiled once and kept current rather than re-derived per query.

> "The wiki is a persistent, compounding artifact."

The division of labor is the load-bearing claim: **the human curates sources, explores, and asks
good questions; the LLM does the summarizing, cross-referencing, filing, and bookkeeping.** Which
inverts why human wikis die — not from lack of reading or thinking, but because maintenance cost
outgrows value. An LLM doesn't get bored and can touch 15 files in one pass, so maintenance cost
falls to ~zero and the wiki survives.

Karpathy's framing: *"Obsidian is the IDE; the LLM is the programmer; the wiki is the codebase."*

## The pattern

**Three layers** — raw sources (immutable), the wiki (LLM-owned), the schema (a `CLAUDE.md`
telling the LLM how to maintain it). The schema is called out as the key file: it's what makes the
LLM a disciplined maintainer instead of a generic chatbot.

**Three operations** — *Ingest* (read → discuss → summarize → propagate across pages → log),
*Query* (read the index, drill in, answer with citations — **and file good answers back as pages**),
*Lint* (health-check for contradictions, stale claims, orphans, missing pages, gaps).

**Two navigation files** — `index.md` (content-oriented catalog; read first when answering) and
`log.md` (chronological, append-only, with a greppable `## [date] op | title` prefix). The claim
worth testing: an index file alone scales to ~100 sources / hundreds of pages, no embeddings
needed.

The document is deliberately abstract and says so — it communicates the pattern and expects the
agent and human to instantiate the specifics together.

## What we adopted

Nearly all of it, plus three project-specific rules recorded in `docs/CLAUDE.md`:

1. **The boundary rule.** Karpathy's examples are research/personal vaults with no competing
   documentation. We already have `playlisting-frontend/CLAUDE.md` (current state) and
   `ROADMAP.md` (the plan). So the vault is forbidden from holding status or plans — it keeps
   only what stays true: concepts, decisions, mechanisms. Without this the vault would drift into
   a third, contradictory status document.
2. **Verify anchors against code.** A wiki about a codebase has a failure mode a research wiki
   doesn't: the subject changes underneath it. So pages cite `file.ts:NN` *and* the symbol name,
   and the lint pass re-verifies them. (Proven necessary immediately — the first pages written
   here had ten wrong line numbers, all caught by grepping before filing.)
3. **`log.md` absorbs the LEARNING_LOG** that `ROADMAP.md:52` had promised since M0 and that never
   existed.

## What we deliberately skipped

- **qmd / search tooling** — the index is plenty at this size, and `grep` covers the rest.
- **Marp decks, Dataview** — no need yet, though frontmatter is written Dataview-compatible so
  it's available later.
- **Image handling** — `raw/assets/` exists, but sources so far are text.

## Open question this raises

The pattern assumes a steady inflow of external sources. This vault's first pages were generated
from *the codebase itself*, not from clippings — the code is effectively source #1. Worth watching
whether the source-driven ingest loop actually gets used here, or whether this stays a
code-derived vault with occasional articles. That answer should shape a future revision of the
schema.
