---
title: "0006 — The project report is typeset in LaTeX, not Word"
type: decision
tags: [report, latex, documentation, formatting]
created: 2026-08-20
updated: 2026-08-20
status: active
decided: 2026-08-19
sources: [sources/aura-report-template.md]
code: [report/report.tex]
---

# 0006 — The project report is typeset in LaTeX, not Word

**Status:** active · **Decided:** 2026-08-19

## Context

The department supplies a completed report as the format reference
([[aura-report-template]]). The obvious approach — and the one taken first — is to copy that
`.docx`, substitute the highlighted fields, and hand it in.

That was built and it worked: the five front-matter pages were produced by editing the template's
raw OOXML directly, which preserved the CHRIST logo, margins, and the Valued-by table byte for
byte, and forced Times New Roman at the document-defaults level.

## What forced the change

Faithfulness to the template turned out to mean **inheriting its formatting defects**, because
they live in the template's own layout rather than in its content:

- the CERTIFICATE heading breaking as "CERTIFI / CATE", mis-aligned
- justified text stretching into visible rivers
- the declaration overflowing to a second page
- the title's colon left at the inherited 12 pt

These were confirmed to be pre-existing by rendering the *original* to PDF and comparing — they
are not artefacts of the edits. Fixing them inside Word's XML means fighting positioning that was
never deliberate to begin with.

## Decision

Rewrite the front matter as **`report/report.tex`**, compiled with **`tectonic`**.

```bash
cd report && tectonic report.tex
```

- **`tectonic`** over a full TeX Live install: one self-contained binary that fetches the packages
  it needs. Nothing to provision on another machine.
- **XeTeX (which tectonic uses) over pdfLaTeX**: `fontspec` can load the *actual* system
  "Times New Roman", rather than a metric clone such as TeX Gyre Termes. The requirement was that
  specific font, so use that specific font — the PDF embeds `TimesNewRomanPSMT` and
  `TimesNewRomanPS-BoldMT`.
- **Hyphenation suppressed** (`\hyphenpenalty=10000`, `\tolerance=3000`,
  `\emergencystretch=3em`). Word does not hyphenate by default, so leaving LaTeX's on made our
  version look unlike every other report in the department. The cost is the occasional loose line;
  that is the correct trade here.
- The `.docx` is kept alongside, in case the department requires a Word file.

## Consequences

**Good.** Every inherited defect is gone. Layout is declarative, so "one page per section" is
enforced by `\clearpage` rather than by counting blank paragraphs, and a text edit cannot silently
reflow the document into six pages. The source diffs meaningfully in git — a `.docx` does not.

**Bad.** Two artefacts can now drift apart; the `.tex` is authoritative and the `.docx` is a
fallback that must be regenerated if the content changes. Anyone editing the report needs
`tectonic` installed.

**Watch for.** Later parts of the report contain tables, figures, and code listings — where LaTeX
pays off further, but where the department's expected styling will need checking against the
reference document again rather than assumed.

## Not a vault concern

The report's *content* — which milestones are complete, what the abstract claims — is a snapshot
that goes stale, and per the boundary rule in [[CLAUDE|the schema]] it stays out of this vault.
Only the build decision is recorded here.

Related: [[aura-report-template]]
