# Deliverables and templates

The standard outputs of every clone sub-project (`~/projects/website-clones/<site>-clone/`).

## NOTES.md (required)

```markdown
# <site> · clone notes

## Source
- Original URL:
- Source repository: (if any)
- Original author:
- License: MIT / Apache / NONE / proprietary  ← must be verified, see the license table in SKILL.md
- Attribution required:

## Stack
- Framework / key libraries / Node version:

## Pre-clone assessment
- Complexity level: L1 / L2 / L3 / L4 / L5 / L6 (see references/assessment.md)
- Mode: faithful clone / visual clone / content remix / technical teardown
- What can be reproduced at high fidelity:
- What needs an approximation or a substitute:
- What will not be cloned:
- Main risks:

## Run it
\`\`\`bash
cd ~/projects/website-clones/<site>-clone
# single-file static site: node <skill>/scripts/serve-clone.mjs --dir . --port 8123
# framework site: nvm use <ver> && npm install && npm run dev
\`\`\`

## What changed (against the original)
- Removed tracking scripts: ... (GA/gtag line numbers)
- ...

## Original vs clone
| Module | Original behaviour | Clone implementation | Difference / trade-off | Evidence |
|---|---|---|---|---|
| Hero |  |  |  | screenshot / file:line |
| Navigation |  |  |  |  |
| Core motion |  |  |  |  |
| Content blocks |  |  |  |  |
| Mobile |  |  |  |  |

## Clone score
- Source evidence: /5
- Structural fidelity: /5
- Visual fidelity: /5
- Motion / interaction: /5
- Responsive: /5
- Functional completeness: /5
- Content replacement: /5
- Legal / deployment risk: /5
- Overall:

## Replacement map (what to change, and where)
- Copy → file, line
- Images / media → folder
- Colours → CSS variables / theme
- 3D models / fonts → ...

## Verification
- [ ] Runs locally, 0 console errors
- [ ] Screenshots compared with the original (RECON/screenshots/)
- [ ] `route-crawl.mjs` route map of original and clone (required for multi-page sites)
- [ ] `interaction-probe.mjs` hover/click/scroll/canvas state evidence (required for interactive sites)
- [ ] `visual-diff.mjs` screenshot diff report (when possible)
- [ ] `audit-clone.mjs` leftover audit report
- What could not be verified (write it down, never fake it): ...
```

## TEARDOWN.md (added for complex interactive sites)

A technical teardown in which **every claim cites a real source line**. Structure:
- **0. The essence in one sentence**
- **A. Real technical teardown** (by pillar: rendering / compositing / physics / interaction / audio; every item cites a line **and an evidence level `SOURCE`/`PARTIAL`/`GUESS`**, see `effect-extraction.md`)
- **B. Check of second-hand analysis** (if there is an AI-written analysis: `claim | real source | accuracy ✅/⚠️/❌ | note`, focused on material errors)
- **C. Transferable method** (general pattern / specific to this site / clone path)

Example: `~/projects/website-clones/marbles-clone/TEARDOWN.md`.

## RECON/ (reconnaissance outputs)
- `screenshots/original-{1440,768,390}.png` the original at three widths
- `screenshots/clone-1440.png` the clone (for comparison)
- `screenshots/visual-diff-1440.png` screenshot diff (when possible)
- `global-recon.json` recon probe output (framework, canvas, scroll library, fonts and so on)
- `routes/original-route-map.json` / `.md` internal route map of the original, with one screenshot per route
- `routes-clone/clone-route-map.json` / `.md` internal route map of the clone, with one screenshot per route
- `interactions/original-interactions.json` / `.md` interaction states, network, console and screenshots of the original
- `interactions-clone/clone-interactions.json` / `.md` the same for the clone
- `asset-manifest.json` asset list of the original and download status (when possible)
- `network/original-network.json` captured API/XHR calls (required for SPA/SaaS)
- `network/fixtures/` saved JSON/text responses
- `sourcemaps/sourcemap-manifest.json` source map search results (do it first for complex front ends)
- `visual-diff-1440.json` pixel diff metrics
- `design-dna.json` structured design identity (for visual clone and content remix modes; started by `dna-scaffold.mjs` or `dembrandt`, then completed by hand; schema in `design-dna.md`)
- `baseline/` the "smallest faithful reproduction" and its evidence pack when reverse-engineering WebGL or effects (see the baseline-first gate in `effect-extraction.md`)

## CLONE_REPORT.md (added when reporting outward or evaluating the skill)

```markdown
# <site> · original vs clone evaluation

## Verdict
- Complexity level:
- Clone mode:
- Overall fidelity:
- Best use: local study / further remix / deployable demo / technical teardown only

## Comparison
| Dimension | Original | Clone | Verdict |
|---|---|---|---|
| Information architecture |  |  |  |
| Visual language |  |  |  |
| Motion and interaction |  |  |  |
| Responsive |  |  |  |
| Content replacement |  |  |  |
| Functional scope |  |  |  |

## Score
Score the 8 dimensions of `references/assessment.md`.

## Known gaps
- 

## Suggested next upgrades
- 
```

## CLONE_AUDIT.md (added before going live)

Generated by `scripts/audit-clone.mjs`. Check above all:
- whether tracking scripts and analytics pixels are gone
- whether the original brand name, foreign-language copy or TODOs are left
- whether external URLs still point at the original site or at third-party resources you do not control
- whether asset and license risks are written down

## Wrap-up
- Update the index row in `~/projects/website-clones/README.md` (status emoji: 🟡 recon / 🟢 running / 🔵 reworking / ✅ live / 🔴 stuck / 🗂️ archived)
- Keep the original source as a read-only baseline `index-original.html`; never edit it
- Stop the local server process when you are done
