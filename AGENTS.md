# Ditto for Codex, Cursor and other agents

Ditto is an agent skill: `SKILL.md` is the workflow, `scripts/` are the tools, `references/` the deep notes. Claude
Code loads it as a plugin; any other agent that reads `AGENTS.md` can follow the same workflow from this file.

## Use it from another agent

1. Clone the repo anywhere (`git clone https://github.com/luigiluft/ditto`), then point your agent at it:
   Codex and OpenCode read this `AGENTS.md`; in Cursor add `SKILL.md` as a rule or `@`-mention it.
2. Check the machine: `node <ditto>/cli/ditto.mjs doctor`. It prints the exact fix for anything missing.
3. Read `SKILL.md` before cloning anything. It holds the two rules and the 7 stages; every stage names its script.

## The two rules (same as SKILL.md)

- **Real source first.** Look for the real code (GitHub, source maps, the deployed static assets) before writing
  any. Code an AI "thought was there" is a guess until checked line by line.
- **Evidence or it did not happen.** Tag every technical claim `SOURCE`, `PARTIAL` or `GUESS`; unmarked means
  `GUESS`. A green gate needs a measurement: `anim-verify` exits 2 (UNVERIFIED) when nothing measurable moved.

## Commands

| Command | What it does |
|---|---|
| `node cli/ditto.mjs doctor` | Checks Node, Playwright, Chromium |
| `node cli/ditto.mjs run <url>` | Recon + freeze + animation inventory + `report.html` with a before/after slider |
| `node cli/ditto.mjs run <url> --clone <url>` | The same report, scoring your rebuild against the original, with a map of what differs |
| `node cli/ditto.mjs <tool> --help` | Usage of one tool (`recon`, `mirror`, `serve`, `dna`, `diff`, `verify`, `inventory`, `audit`, `shaders`, `scene`, ...) |
| `npm test` | Offline unit tests |
| `npm run test:e2e` | Browser tests against local fixtures only |

## Working on this repo

- Node 20+, ES modules, no build step. Every script runs with `node scripts/<name>.mjs --help`.
- Scripts that open a browser load Playwright through `scripts/lib/playwright-loader.mjs`; never import
  `playwright` directly.
- Tests never touch a public site: e2e runs against `test/fixtures/` and `examples/`.
- English only, in code, comments, output and docs.
