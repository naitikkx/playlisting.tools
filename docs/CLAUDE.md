# docs/ — The Project Wiki (schema)

This directory is an [Obsidian](https://obsidian.md) vault run on the **LLM Wiki** pattern
(source: [[llm-wiki-summary]]). **You (Claude) write and maintain every page except `raw/`.**
Naitik curates sources, asks questions, and reads. You do the summarizing, cross-referencing,
filing, and bookkeeping.

Read this file before touching anything in `docs/`.

---

## The one rule that keeps this vault from rotting

Three docs in this repo describe the project. They must never overlap:

| File | Owns | Changes |
| ---- | ---- | ------- |
| `playlisting-frontend/CLAUDE.md` | **What exists now** — file map, current status, conventions | Every slice |
| `ROADMAP.md` | **What we build next and why in that order** — milestones, slices | Every slice |
| `docs/` (this vault) | **Why it is this way, and what the ideas mean** — concepts, decisions, mechanisms | Rarely; it compounds |

**Never restate status or plans in the vault.** No checkboxes, no "in progress", no milestone
tables. If a fact goes stale the moment a slice ships, it belongs in `CLAUDE.md`, not here.
A concept page explaining *how a confirmation gate works* stays true for years. A line saying
*"Slice 3b is next"* is wrong within a week. When you catch yourself writing the second kind,
stop and put it in `ROADMAP.md` instead.

---

## Layout

```
docs/
├── CLAUDE.md      ← this file: the schema. Co-evolves as we learn what works.
├── index.md       ← catalog of every page. Read this FIRST when answering a query.
├── log.md         ← append-only chronological record. Absorbs the LEARNING_LOG
│                    that ROADMAP.md:52 has always promised.
├── raw/           ← Naitik's sources. IMMUTABLE — read, never edit, never delete.
│   └── assets/    ← downloaded images (Obsidian attachment folder)
├── concepts/      ← a transferable idea + where it lives in OUR code
├── decisions/     ← ADR-style: a choice we made, its alternatives, and why
├── systems/       ← how one of OUR subsystems actually works, end to end
└── sources/       ← one summary page per ingested item in raw/
```

**Which folder?** Ask what the page would still be true about in five years:
- True of software in general → `concepts/` (*"RLS is enforcement in the database"*)
- True of a moment we chose → `decisions/` (*"we picked Groq in July 2026 because…"*)
- True of this codebase's machinery → `systems/` (*"the sync engine diffs snapshot_id"*)
- True of something we read → `sources/`

---

## Page conventions

**Filenames** — kebab-case, no spaces. Basenames must be **unique across the whole vault**,
because Obsidian resolves `[[wikilinks]]` by basename. Decisions are numbered: `0007-some-choice.md`.

**Frontmatter** — every page. `updated` and `sources` are what make the vault auditable:

```yaml
---
title: Row-Level Security
type: concept          # concept | decision | system | source | index | log
tags: [database, security, supabase]
created: 2026-08-19
updated: 2026-08-19
sources: []            # links to sources/ pages or raw/ files this draws on
code: [playlisting-backend/supabase/schema.sql]   # files this page explains
---
```

**Links** — link liberally with `[[page-name]]`. A link to a page that doesn't exist yet is
**not an error** — Obsidian shows it as unresolved, and it becomes a to-do the lint pass picks up.
Aim for every page reachable from `index.md` and linked by at least one sibling; orphans are a
lint finding.

**Code anchors** — cite as `path/to/file.ts:NN` (clickable in Claude Code). Line numbers drift,
so: always name the *symbol* too (`gateRemoveTrack` in `ai-chat/index.ts:294`), so the anchor is
recoverable by grep after a refactor. The lint pass re-verifies anchors.

**Voice** — explain to someone smart who hasn't seen this code. Concept pages follow the
side-by-side shape Naitik prefers: **the idea in general → why this project needs it → exactly
where it lives in our code**. Concrete over abstract. No filler.

---

## Operations

### Ingest — a new file appears in `raw/`

1. Read it fully.
2. **Discuss the takeaways with Naitik before writing.** Don't file silently; the conversation
   is where you learn what to emphasize. One source at a time is the default here — it matches
   the Primer → Build → Recap teaching protocol in `ROADMAP.md`.
3. Write `sources/<name>.md`: what it is, the argument, what it means *for this project*,
   and what we should do differently (if anything).
4. **Propagate.** This is the part that makes the vault compound rather than accumulate: update
   every existing page the source touches. New evidence strengthens a claim → say so. It
   contradicts one → flag the contradiction on the page in a `> [!warning] Contradiction` callout,
   with both sources cited. Never silently overwrite a claim.
5. Update `index.md`, append to `log.md`.

### Query — Naitik asks a question

1. Read `index.md` first, then drill into the pages it points at. Grep the vault to catch what
   the index missed.
2. Answer with **citations to vault pages** (and to `file:line` where code is the authority).
3. **If the answer was worth asking, file it.** A good synthesis is a new page — don't let it die
   in chat scrollback. That's how exploration compounds. Ask before filing if you're unsure it's durable.
4. Append to `log.md`.

### Lint — health check on request

Run `python3 docs/lint.py` first. It mechanises the checkable rules — anchor
resolution and symbol proximity, unresolved `[[links]]`, orphans, status/plan drift,
frontmatter — and exits non-zero on a real error. Its symbol check is a *heuristic*:
two anchors on one markdown line, or a symbol named in prose, produce false positives.
Triage every warning against the code before acting on it; never "fix" a warning by
editing a page you haven't verified.

Then read for what a script cannot see:
- **Contradictions** between pages, and claims a newer source superseded
- **Stale code anchors** — verify each `file:line` still points at the named symbol
- **Drift into `CLAUDE.md`/`ROADMAP.md` territory** — status or plans that leaked into the vault
- **Orphans** (no inbound links) and **unresolved `[[links]]`** worth writing
- **Concepts referenced everywhere but lacking a page**
- **Gaps** a web search or a new source could fill

### Log format

Append-only, newest at the bottom, one consistent prefix so `grep '^## \[' log.md | tail -5`
works:

```
## [2026-08-19] ingest | LLM Wiki (karpathy)
## [2026-08-19] query  | Why does /dashboard skip the auth guard?
## [2026-08-19] lint   | 3 stale anchors, 1 orphan
```

Keep entries to a line or three: what happened, which pages changed, what we concluded.

---

## Rules for you

- **`raw/` is read-only.** It is the source of truth. If a source is wrong, say so on its
  `sources/` page — never edit the original.
- **Never invent a citation.** If a claim isn't in a source or in the code, mark it
  `> [!question] Unverified` or leave it out. A wiki that fabricates is worse than no wiki.
- **Grep the code before writing about the code.** Every technical claim here should be one you
  verified in the actual files, not one you carried over from `CLAUDE.md`.
- **Small, surgical edits.** Update the paragraph that changed; don't rewrite whole pages.
- **Touch many pages per ingest.** One source legitimately updates 5–15 pages. That breadth is
  the entire point — it's the bookkeeping humans abandon and you don't.
- **This schema is not frozen.** When a convention stops earning its keep, say so and propose
  the change. Naitik and you co-own this file.
