---
title: Log
type: log
updated: 2026-08-19
---

# Log

Append-only, newest at the bottom. Absorbs the `LEARNING_LOG.md` that `ROADMAP.md:52` promised.

Greppable: `grep '^## \[' log.md | tail -5`

---

## [2026-08-19] setup | Vault instantiated from the LLM Wiki pattern

Read `raw/llm-wiki.md` and instantiated a concrete version for this project.

- Wrote the schema (`docs/CLAUDE.md`): three-layer structure, page conventions, the ingest /
  query / lint workflows, and the **boundary rule** — the vault holds concepts, decisions, and
  mechanisms; `playlisting-frontend/CLAUDE.md` holds current state; `ROADMAP.md` holds the plan.
  Nothing status-shaped goes here.
- Seeded 6 concept pages, 5 decisions, 5 system pages, 1 source summary, plus `index.md` and this
  log. All content derived from reading the actual code, not from the existing docs.
- **Caught while writing:** ten `file:line` anchors in [[manual-tool-use-loop]] and two in
  [[row-level-security]] were estimated rather than verified, and all were wrong. Grepped every
  symbol and corrected them before filing. This is why the schema now requires citing the symbol
  name alongside the line number, and why lint re-verifies anchors.

## [2026-08-19] finding | Two live issues surfaced by running the app

Recorded on the pages they belong to rather than in a status doc:

- `/dashboard` is exempt from the auth guard (`middleware.ts:31`) behind a
  `TODO: Remove after Supabase is configured` comment that has outlived its reason — confirmed
  `curl localhost:3000/dashboard` returns 200 with no session. Not a data leak (RLS returns no
  rows) but the guard should be restored. Filed in [[auth-flow]] and [[oauth-pkce]].
- Middleware also matches `/api/*`, so unauthenticated API calls get a 307 to `/login` and never
  reach the handlers' 401 branch — `postAction` would try to parse an HTML page as JSON. Filed in
  [[auth-flow]].

## [2026-08-19] write | Two concept pages: edge-functions, the-two-write-paths

Filled the two unresolved `[[links]]` the index flagged. Both were referenced from existing pages
before they existed — the pattern working as intended: a broken link marked the gap.

- [[edge-functions]] — Deno-not-Node, statelessness and what it forces (resent transcripts,
  bounded batch sizes), why the work isn't in Next.js, and the unusual caller: Postgres itself via
  `pg_cron` + `pg_net`. Records the `service_role`-key-in-migrations debt as a *consequence* of
  that invocation pattern rather than an accident.
- [[the-two-write-paths]] — the asymmetry that explains the codebase's shape. Sharpened the rule
  while writing it: the dividing line is **not** read-vs-write but *"does this touch Spotify?"* —
  `searchTracks` is a read that takes the server path, and `scheduleRemoval` is a write that takes
  the browser path. Both fit once the constraint is stated as *token refresh needs the client
  secret*.

All 11 new anchors verified by grep before filing. Vault now: 8 concepts, 5 decisions, 5 systems,
1 source. Lint: no orphans, no unresolved links.

## [2026-08-20] ingest | AURA.ai Project Report (CHRIST format reference)

A completed report from another team, dropped into `raw/` as the format reference for ours.
Filed [[aura-report-template]].

Key finding: the document carries **exactly 25 yellow-highlighted runs, all within the title
page, certificate, and AI declaration** — the university's fill-in-the-blank fields. Two traps
recorded on the page, because both are easy to get wrong in opposite directions: the
acknowledgements and abstract are *unhighlighted yet must be rewritten* (they are the previous
team's prose, not boilerplate), while some unhighlighted text is still project-specific — the
degree line, the declared AI percentage, and the running header, which reads "AURA.ai" and lives
in `header1.xml`/`header2.xml` outside the document body.

Also catalogued the template's own formatting defects (broken "CERTIFI / CATE" heading, stretched
justification, the declaration overflowing a page), confirmed pre-existing by rendering the
original to PDF and comparing rather than assumed.

## [2026-08-20] write | 0006 — report typeset in LaTeX

Filed [[0006-report-typeset-in-latex]]. The first build edited the template's raw OOXML directly,
which preserved the logo and margins exactly — but faithfulness meant inheriting the defects
above. Rewrote the five front-matter pages as `report/report.tex`, compiled with `tectonic`
(XeTeX, so `fontspec` loads the real Times New Roman rather than a metric clone). The report's
*content* stays out of the vault under the boundary rule; only the build decision is recorded.

## [2026-08-20] lint | First mechanised pass — 1 real defect, in the schema itself

Wrote `docs/lint.py` so the checkable rules stop being a manual grep: anchor resolution + symbol
proximity, unresolved links, orphans, status/plan drift, frontmatter.

- **1 real defect, and it was in `CLAUDE.md`** — the schema's own worked example of how to cite an
  anchor pointed `gateRemoveTrack` at `ai-chat/index.ts:301`; it is at `:294`. The rule requiring
  symbol names alongside line numbers proved itself against the file that states the rule.
- First run also reported 2 false errors (a raw source flagged as an orphan; the schema flagged
  for missing frontmatter) and 19 warnings. Refined the tool rather than the pages: raw sources
  and the schema are now exempt from page-level checks, and the symbol heuristic reads only the
  markdown line containing the anchor instead of a ±90-character window that was bleeding into
  neighbouring table rows.
- Final state: 25 pages, 97 anchors, **0 errors, 7 warnings — all seven verified false positives**
  (two anchors sharing one line, or a symbol named only in prose). No page was edited to silence a
  warning.

Still outstanding, outside the vault: `ROADMAP.md:261` claims "Playlist discovery is unbuilt" and
cites `sync-playlists/index.ts:407`. Discovery shipped in M1 (`discoverOwnedPlaylists` at `:211`)
and line 407 is now unrelated. The surrounding note is still valid for *monitored* playlists, so
it needs an edit rather than a deletion.

## [2026-12-25] ingest | Playlist Scheduler spec + the reference app's source

Two sources, ingested together because one describes the other: `raw/playlist-scheduler-core-
functionalities.md` (ten sections of behaviour) and `raw/playlist-time-capsule/` (the code it was
written from; behaviour reference only, nothing in it run, its `.env` not opened). Filed
[[playlist-scheduler-spec]] and [[playlist-time-capsule-app]].

Measured against the spec, the app covered no section in full (seven in part, three not at all),
and section 10 exposed two security weaknesses of our own. The build that followed is recorded in
`CLAUDE.md` and `ROADMAP.md`; the vault keeps the reasoning:

- Filed [[0007-placement-jobs-and-safe-removal]]: one job row per placement; count, delete,
  verify; never retry an add, always retry a removal; why `snapshot_id` is not a guard; why our
  spike rule judges the last completed day as well.
- Rewrote [[scheduling-and-the-worker]] for the job model (the old page described
  `scheduled_tasks`, now retired). Extended [[auth-flow]] with the two kinds of caller
  (`requireUser`, `requireCron`) and the Vault-read cron secret.
- Propagated: [[the-two-write-paths]] (its "exception that proves it", a browser-side insert, no
  longer exists; the rule is restated), [[the-action-layer]], [[edge-functions]] (the key-in-SQL
  callout becomes the general lesson), [[sync-engine]] (collaborative playlists; "unreadable is
  not empty"), [[oauth-pkce]] (the `/dashboard` exemption is gone), [[ai-chat-brain]].

**One contradiction flagged, not smoothed over:** the spec calls the `snapshot_id` sent with a
removal a guard; Spotify's documentation (read 2026-12-25) says a supplied snapshot is applied
and merged. Callouts on both the source page and 0007. **One thing still unverified:** nothing
here has been observed against a live Spotify playlist, including the assumption the whole
removal design rests on (delete-by-URI removes every copy). Marked `Unverified` where it is used.

## [2026-12-25] lint   | After the ingest

The build moved a lot of code, so anchors drifted across pages this ingest did not otherwise
touch. Fixed the four hard errors (anchors into the chart and scheduling functions that used to
sit in the frontend's `queries.ts` and no longer exist) and re-anchored every page edited above.

Two kinds of finding remain, neither fixed by editing pages:

- **"no such file" errors for every new file** (`auth.ts`, `placement-logic.ts`, `safe-remove.ts`,
  `jobs.ts`, the frontend `placements.ts` and `insights.ts`, migrations `009` and `010`). The
  lint lists files with `git ls-files`, and these are not committed yet. Each anchor was checked
  by grep against the working tree when written. They clear on their own once the files are
  tracked; if they should not have to wait, the lint needs to read the working tree instead.
- **Stale line numbers** in [[confirmation-gate]], [[manual-tool-use-loop]], [[token-economics]],
  [[optimistic-ui]], [[0001-groq-over-gemini]] and [[0003-guardrails-in-code-not-prompt]], each
  still recoverable by its symbol name. Left for a dedicated lint pass, per the rule not to edit
  a page that has not been re-verified.

