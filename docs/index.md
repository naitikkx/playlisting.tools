---
title: Index
type: index
updated: 2026-12-25
---

# Index

The catalog of this vault. **Read this first when answering a question**, then drill into the
pages it points at. Maintained by Claude — see [[CLAUDE|the schema]] for conventions.

> **What is *not* here:** current status and the build plan. Those live in
> `playlisting-frontend/CLAUDE.md` (what exists now) and `ROADMAP.md` (what's next).
> This vault holds only what stays true: ideas, choices, and mechanisms.

**Health check:** `python3 docs/lint.py` — verifies code anchors, `[[links]]`, orphans,
status/plan drift, and frontmatter. Its symbol check is a heuristic; triage warnings against the
code rather than trusting them.

---

## Concepts — transferable ideas, mapped to our code

| Page | One line |
| ---- | -------- |
| [[row-level-security]] | The database enforces "you may only see your own rows", so a forgotten filter returns nothing instead of everything |
| [[manual-tool-use-loop]] | How an LLM "calls" a function: it emits a request, our code decides and executes |
| [[confirmation-gate]] | Split decide from execute, put a human in the seam — the project's central safety mechanism |
| [[oauth-pkce]] | Acting on a user's behalf without their password, and why we store the refresh token ourselves |
| [[optimistic-ui]] | Assume success, roll back on failure — plus `dataVersion`, the global refetch signal |
| [[token-economics]] | Why tool results must be small computed answers, and why 12k shared TPM is the scaling wall |
| [[edge-functions]] | Serverless Deno next to the database — stateless, URL imports, and invoked by Postgres itself |
| [[the-two-write-paths]] | Reads go browser→Postgres; every write goes through a server, which holds the Spotify secret and the rules that must not be skipped |

## Decisions — choices we made, and why

| Page | Decision | Status |
| ---- | -------- | ------ |
| [[0001-groq-over-gemini]] | Groq + Llama, after Gemini's free tier came back `limit: 0` | active |
| [[0002-manual-loop-over-langchain]] | Hand-write the ~60-line loop; frameworks fight the confirm gate | active |
| [[0003-guardrails-in-code-not-prompt]] | Model output is untrusted input; safety is TypeScript, not instructions | active |
| [[0004-spotify-first-db-second]] | Spotify is the source of truth; failures degrade to staleness, not lies | active |
| [[0005-mcp-deferred-to-m6]] | BYO-LLM via MCP moves cost and rate limits to the user — later, alongside in-app chat | proposed |
| [[0006-report-typeset-in-latex]] | The project report is built from `report.tex` with `tectonic`, not by editing the Word template | active |
| [[0007-placement-jobs-and-safe-removal]] | One job row per placement; count, delete, verify; never retry an add, always retry a removal; `snapshot_id` is not a guard; spikes judged on the last completed day too | active |

## Systems — how our machinery actually works

| Page | Covers |
| ---- | ------ |
| [[the-action-layer]] | The write primitives (playlist actions and job actions) and the three-layer path; why the AI needed no new write path |
| [[sync-engine]] | `snapshot_id` diffing, discovery (owned + collaborative), follower snapshots, "unreadable is not empty", and the 1,920/day ceiling |
| [[ai-chat-brain]] | The chat request path end to end, the tool surface, and what each hardening fix was for |
| [[auth-flow]] | Login → consent → callback → refresh-token capture → first sync; then how each request proves its caller (JWT or cron secret) and why cron reads its secret from Vault |
| [[scheduling-and-the-worker]] | Promise + worker: a placement job's ten statuses, claiming with `SKIP LOCKED`, the minute worker, and safe removal |

## Sources

| Page | What it is |
| ---- | ---------- |
| [[llm-wiki-summary]] | Karpathy's LLM Wiki pattern — the method this vault runs on (`raw/llm-wiki.md`) |
| [[aura-report-template]] | The department's reference project report — page format, the 25 highlighted blanks, and its own defects |
| [[playlist-scheduler-spec]] | The ten-section description of Playlist Scheduler we measured the app against, where we differ on purpose, and where it is wrong (`raw/playlist-scheduler-core-functionalities.md`) |
| [[playlist-time-capsule-app]] | The reference app's source — behaviour reference only: what we took, what its own roadmap admits, where we chose differently (`raw/playlist-time-capsule/`) |

---

## Worth writing next

No unresolved `[[links]]` remain. Gaps noticed while writing, not yet linked from any page:

- **`insights-derivations`** (system) — how the Insights numbers and charts are computed: the
  window maths in `utils/insights.ts`, and the four chart rules in `utils/chartData.ts` (daily
  change only between consecutive days; turnover only from the day tracking began, because
  earlier months have survivors but no removals; fixed age bins; artists split from a joined
  string). Also why every chart query pages past PostgREST's 1,000-row cap (`utils/paging.ts`).
- **`design-tokens`** (concept) — semantic color tokens switched by `data-theme`, why components
  never name a palette color, and how a pre-paint script avoids a theme flash.
- **`claiming-work-with-skip-locked`** (concept) — the general pattern behind `claim_due_adds`:
  find-and-mark in one statement so overlapping workers never share a job.
- **`the-monorepo-boundary`** (decision) — why frontend and backend stay strictly separated, and
  why migrations are applied by hand in the SQL Editor rather than by CLI.
- **`spotify-api-2026`** (reference) — the endpoint shapes this project depends on
  (`/items` not `/tracks`; `{items:[{uri}]}` for delete; `PUT {uris}` to replace), which cost real
  debugging time.
- **`caching-and-source-of-truth`** (concept) — the general pattern behind
  [[0004-spotify-first-db-second]]: `snapshot_id` as an ETag, and why a cache that can self-heal
  changes which failures matter.
