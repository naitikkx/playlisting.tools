#!/usr/bin/env python3
"""
Vault lint — run from anywhere:  python3 docs/lint.py

Checks the health rules in docs/CLAUDE.md:
  1. code anchors  — every `file.ts:NN` resolves, is in range, and (when the page
     names a symbol next to it) still points at that symbol
  2. wikilinks     — every [[link]] resolves; backticked examples are ignored
  3. orphans       — every page has at least one inbound link
  4. drift         — status/plan language that belongs in CLAUDE.md or ROADMAP.md
  5. frontmatter   — every page carries title/type/updated
Exit code is non-zero if anything in 1-3 fails, so it can gate a commit.
"""
import re, os, sys, glob, subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, 'docs')

def rel(p): return os.path.relpath(p, ROOT)

def strip_code(t):
    """Remove fenced blocks and inline code so examples aren't linted as real."""
    t = re.sub(r'```.*?```', '', t, flags=re.S)
    return re.sub(r'`[^`\n]*`', '', t)

pages = sorted(glob.glob(DOCS + '/**/*.md', recursive=True))
raw   = {os.path.basename(p)[:-3] for p in glob.glob(DOCS + '/raw/**/*.md', recursive=True)}
names = {os.path.basename(p)[:-3]: p for p in pages}
tracked = subprocess.check_output(['git', 'ls-files'], cwd=ROOT).decode().split()
bybase = {}
for p in tracked:
    bybase.setdefault(os.path.basename(p), []).append(p)

anchor_re = re.compile(r'((?:[\w./-]+/)?)([A-Za-z0-9_\-]+\.(?:ts|tsx|sql|py))(?::(\d+))')
errors, warns = [], []

# ---- 1. code anchors -------------------------------------------------------
checked = 0
for md in pages:
    txt = open(md).read()
    for m in anchor_re.finditer(txt):
        hint, base, line = m.group(1), m.group(2), int(m.group(3))
        cands = bybase.get(base, [])
        if not cands:
            errors.append(f"{rel(md)}: no such file `{base}`"); continue
        # disambiguate using the path hint written in the doc itself
        path = cands[0]
        if len(cands) > 1:
            hinted = [c for c in cands if hint and c.endswith(hint.strip('/') + '/' + base)]
            if hinted: path = hinted[0]
            else:
                near = txt[max(0, m.start()-120):m.start()]
                for c in cands:
                    if c.split('/')[-2] in near: path = c; break
        lines = open(os.path.join(ROOT, path)).read().split('\n')
        checked += 1
        if line > len(lines):
            errors.append(f"{rel(md)}: {base}:{line} exceeds {len(lines)} lines ({path})"); continue
        # symbol check: a backticked identifier next to the anchor should be nearby.
        # log.md is exempt — it records history, and may legitimately quote an anchor
        # that was WRONG at the time (that is the point of the entry).
        if os.path.basename(md) == 'log.md': continue
        ls = txt.rfind('\n', 0, m.start()) + 1
        le = txt.find('\n', m.end());  le = len(txt) if le == -1 else le
        syms = re.findall(r'`([A-Za-z_][A-Za-z0-9_]{3,})`', txt[ls:le])
        if syms:
            window = '\n'.join(lines[max(0, line-4):line+3])
            if not any(s in window for s in syms):
                warns.append(f"{rel(md)}: {base}:{line} — none of {syms[:3]} found within ±3 lines")

# ---- 2. wikilinks & 3. orphans --------------------------------------------
inbound = {n: 0 for n in names}
for md in pages:
    body = strip_code(open(md).read())
    for link in re.findall(r'\[\[([^\]|]+)', body):
        link = link.strip()
        if link in names or link in raw:
            if link in inbound and names.get(link) != md: inbound[link] += 1
        else:
            errors.append(f"{rel(md)}: unresolved [[{link}]]")

for n, c in inbound.items():
    if c == 0 and n not in ('index', 'log', 'CLAUDE') and '/raw/' not in names[n]:
        errors.append(f"{rel(names[n])}: orphan (no inbound links)")

# ---- 4. drift --------------------------------------------------------------
DRIFT = re.compile(r'(?:^|\s)(?:- \[[ x◑]\]|TODO:|in progress|Slice \d+ (?:is )?next|next up)',
                   re.I | re.M)
for md in pages:
    if os.path.basename(md) in ('log.md', 'CLAUDE.md'): continue
    for m in DRIFT.finditer(strip_code(open(md).read())):
        warns.append(f"{rel(md)}: possible status/plan drift — {m.group(0).strip()!r}")

# ---- 5. frontmatter --------------------------------------------------------
for md in pages:
    if '/raw/' in md or os.path.basename(md) == 'CLAUDE.md': continue
    head = open(md).read()[:400]
    if not head.startswith('---'):
        errors.append(f"{rel(md)}: missing frontmatter")
    else:
        for key in ('title:', 'type:', 'updated:'):
            if key not in head: warns.append(f"{rel(md)}: frontmatter missing {key}")

# ---- report ----------------------------------------------------------------
print(f"pages {len(pages)}   anchors checked {checked}")
print(f"errors {len(errors)}   warnings {len(warns)}\n")
for e in errors: print("  ERROR  ", e)
for w in warns: print("  warn   ", w)
sys.exit(1 if errors else 0)
