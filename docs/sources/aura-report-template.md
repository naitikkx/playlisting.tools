---
title: "AURA.ai Project Report (CHRIST template)"
type: source
tags: [academic, report, template, formatting]
created: 2026-08-20
updated: 2026-08-20
raw: raw/AURA_AI_Christ_Assist_Project_Report-1-corrected.docx
author: Shrey Bhandari, Mathi Aashish Joyson, Aditya Sharma
published: V Semester B.Sc. project report, CHRIST (Deemed to be University), 2026
ingested: 2026-08-20
---

# Source — AURA.ai Project Report (CHRIST template)

**Raw:** `docs/raw/AURA_AI_Christ_Assist_Project_Report-1-corrected.docx` (2.4 MB, 659 body
elements, 34 tables, 16 images)

A completed V Semester project report from another team at the same department, supplied as the
**format reference** for our own report. Its subject (an AI voice agent for admissions) is
irrelevant to us; its *structure and conventions* are the point.

## What it prescribes

**Front matter, one page each:** title page · certificate · AI usage declaration ·
acknowledgements · abstract. Then a table of contents and six parts (Introduction, System Analysis
and Requirements, System Design, Implementation, Testing, Conclusion) plus appendices.

**Page setup:** A4, 1 inch top/bottom, 1.5 inch left (binding), 1 inch right. Body 12 pt.
A running header carrying the project name and page number, and a footer reading
"Department of Computer Science, CHRIST (Deemed to be University)" — both beginning at the
acknowledgements, not on the front three pages, via a section break.

## The key discovery: yellow highlighting marks the blanks

The document contains exactly **25 highlighted runs, all inside the title page, certificate, and
AI declaration**. They are the university's fill-in-the-blank fields — title, student names and
register numbers, guide, AI tool names and purposes, date. Everything unhighlighted is boilerplate
to reproduce verbatim.

Two consequences worth recording, because both are easy to get wrong:

1. **The acknowledgements and abstract carry no highlighting** — not because they are fixed, but
   because they are *prose the team wrote*. They must be written fresh for each project even
   though nothing marks them as variable. Highlight absence does not mean "keep".
2. **Some unhighlighted text is still project-specific.** The degree line
   ("B.Sc. (Computer and Statistics)"), the declared AI usage percentage (45%), and — easily
   missed — the **running header, which reads "AURA.ai" and lives in `header1.xml`/`header2.xml`,
   outside the document body entirely.**

## Known defects in the template itself

Reproducing it faithfully means reproducing its flaws, so they are catalogued here and were
corrected in our version — see [[0006-report-typeset-in-latex]]:

- The **CERTIFICATE heading renders broken as "CERTIFI / CATE"**, the first half pushed to the
  right margin. Present in the original's own PDF; not an artefact of our editing.
- Word's justification stretches lines into visible rivers ("CHRIST (Deemed to  be University)").
- The AI declaration **overflows onto a second page** with four tools listed, breaking the
  one-page-per-section rule the format otherwise implies.
- The title-page colon sits at the inherited 12 pt while the rest of the title is 17–19 pt.
- Internal inconsistency: the title page says "B.Sc. (Computer and Statistics)" while the
  certificate says "BSc-CS".
- A typo in the certificate: `Aditya Sharma(2548505` — unclosed parenthesis.

## What we did with it

Reproduced the five front-matter pages for Playlisting.tools, substituting all 25 fields, writing
the acknowledgements and abstract fresh, and correcting the defects above.
[[0006-report-typeset-in-latex]] records why the final artefact is LaTeX rather than an edited
copy of this file.

Related: [[0006-report-typeset-in-latex]]
