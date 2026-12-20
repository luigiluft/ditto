<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/wordmark-dark.svg">
    <img alt="ditto" src="docs/media/wordmark-light.svg" width="320">
  </picture>
</p>

<p align="center"><b>Point it at a website. It studies the real thing, proves what it found, then rebuilds it wearing your brand.</b></p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#30-seconds">30 seconds</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#the-two-rules">The two rules</a> ·
  <a href="#how-it-compares">Compare</a> ·
  <a href="#known-limits">Limits</a>
</p>

<p align="center">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-6a55f0">
  <img alt="Node 20+" src="https://img.shields.io/badge/node-20%2B-14a86b">
  <img alt="Claude Code plugin" src="https://img.shields.io/badge/Claude%20Code-plugin-0b0d12">
</p>

<p align="center">
  <img alt="The report ditto run --clone wrote for a demo page and a rebuild with three mistakes: a 4/5 score, a before/after slider that reveals the wrong headline font and brand colour, and a red map of every pixel that differs" src="docs/media/report.gif" width="900">
  <br><sub>The report <code>ditto run original.html --clone clone.html</code> wrote for the demo in <a href="examples/run-demo"><code>examples/run-demo</code></a>, recorded in a browser. The rebuild has three deliberate mistakes (headline font, brand colour, card spacing); the score, the slider and the red diff map catch all three.</sub>
</p>

## What it is

Ditto is a [Claude Code](https://docs.claude.com/en/docs/claude-code) skill and plugin for cloning and rebranding websites. It ships a toolbox of Node + Playwright scripts that capture a site's real source, design tokens and motion, and a method that keeps the agent honest: nothing gets built from a guess, and nothing is called done until a browser measures it.

## Why it exists

Ask an AI to "clone this site" and you get one of two things: a dead HTML mirror that breaks on the first SPA route, or code guessed from a screenshot that looks plausible and is wrong the moment it moves. Ditto takes the slower, provable path: freeze what the page really loaded, measure what really moves, and score the rebuild against the original, so "it matches" is a number.

## Install

In Claude Code:

```text
/plugin install ditto --marketplace luigiluft/ditto
```

On a Claude Code older than 2.1.275, use the two-step form: `/plugin marketplace add luigiluft/ditto`, then `/plugin install ditto@ditto`. Other agents (Codex, Cursor, OpenCode) read [`AGENTS.md`](AGENTS.md).

Inside Claude Code the agent calls the tools for you. To run them yourself from a terminal, call the CLI by path, `node <plugin or clone dir>/cli/ditto.mjs <command>`, or put `ditto` on your PATH once with `npm i -g github:luigiluft/ditto`. The examples below use the short form.

The scripts need Playwright in the project you clone into. `ditto doctor` tells you exactly what is missing:

<p align="center"><img alt="ditto doctor: node, playwright, chromium and skill checks pass; dembrandt is reported as optional" src="docs/media/doctor.gif" width="760"></p>

```bash
npm i -D playwright && npx playwright install chromium   # once per project
npm i -D dembrandt                                      # optional: measured design tokens
```

## 30 seconds

```bash
ditto run https://example.com          # recon + freeze + motion inventory + report.html
ditto run https://example.com --clone http://localhost:3000   # score your rebuild against it
```

<p align="center"><img alt="ditto run on example.com: recon-site, mirror-site, a second recon of the frozen copy, visual-diff and anim-inventory, then the report path and a 5/5 score" src="docs/media/run.gif" width="760">
<br><sub>Captured from a real run and replayed at 4×; the output is verbatim.</sub></p>

Open `ditto-run/report.html`. Left of the handle is the live page, right is the frozen local copy that Ditto saved, every asset the page really requested, with the pixel score on top. Once your rebuild runs, `--clone <its url>` writes the same report for it instead (the page at the top of this README), with a map of every pixel that differs.

Then, in Claude Code, describe the job:

> *clone this landing page and rebrand it for my project* (with a URL)
> *copy this scroll animation 1:1*

Ditto walks the stages below, keeps a `NOTES.md` with an evidence tag on every finding, and won't call the clone finished until the verify gate passes.

## How it works

```mermaid
flowchart LR
  A[Source first] --> B[Recon] --> C[Freeze] --> D[DNA] --> F[Rebuild] --> G{Verify}
  G -- under 4/5 --> F
  G -- pass --> H[Ship]
```

| Stage | Tool | What you get |
|---|---|---|
| Source first | `gh search`, `ditto sourcemaps` | the real code, when it is public and the license allows |
| Recon | `ditto recon` | framework fingerprint (Three, GSAP, Lenis, React, Next, Vue), counts, screenshots at 3 widths |
| Freeze | `ditto mirror`, `ditto network`, `ditto routes` | a local copy with every asset the page loaded, SPA fixtures, a route map |
| DNA | `ditto brand`, `ditto dna` | `design-dna.json` with colour roles, type scale, spacing, radii and shadows measured on the page |
| Rebrand | `ditto rebrand` | a Tailwind v4 `@theme`: the target's rhythm, your brand in every colour and font role |
| Motion | `ditto inventory`, `ditto verify` | what moves and how, then a curve-level check of the rebuild |
| Verify | `ditto diff`, `ditto compare`, `ditto audit` | a 1 to 5 pixel score per screenshot pair (recon shoots 1440, 768 and 390), and a sweep for tracking and brand residue |

Every tool is a plain script: `ditto <tool> --help`, or `node scripts/<tool>.mjs`.

## The two rules

**1. Real source first.** An AI explanation of how an effect works is a hint, not code. Each finding carries a tag: `SOURCE` (real code, source map, runtime dump, network response), `PARTIAL` (a name or a slice), or `GUESS` (looks right). Untagged means `GUESS`, and `GUESS` is never implemented until it becomes `SOURCE`. The case that made this a rule is in [`references/marbles-case.md`](references/marbles-case.md): an effect described with confidence as ray marching turned out to be sphere intersection plus an SVG displacement map, two unrelated algorithms.

**2. Measured, not eyeballed.** A frame diff cannot see motion: two animations with the same first and last frame look identical to it. `ditto verify` samples the moving property over time on both sides and compares the curves. CSS and Web Animations are seeked through the browser engine; motion driven from JavaScript (GSAP, `requestAnimationFrame`) runs under a controlled clock and is sampled frame by frame. Here the gate passes a GSAP clone with the right ease and fails one with `ease: "none"`, even though both start and end in the same place:

<p align="center"><img alt="Three local GSAP pages animate; ditto verify returns MATCH at 0.5% curve error for the right ease and DIVERGE at 24% for the linear one" src="docs/media/gate.gif" width="900"></p>

The same check for CSS easing, with the curves plotted, is in [`docs/anim-verify-proof.png`](docs/anim-verify-proof.png); the pages are in [`examples/anim-demo/`](examples/anim-demo/) and [`test/fixtures/`](test/fixtures/).

## How it compares

| Approach | Good at | Where it stops |
|---|---|---|
| Mirror tools (wget, HTTrack) | a byte-for-byte offline copy of static pages | no SPA state, no rebuild, no rebrand, nothing checks the result |
| Screenshot to code (AI from an image) | a fast first draft of a layout | guesses the code; motion, WebGL and real tokens are invented |
| [ai-website-cloner-template](https://github.com/JCodesMore/ai-website-cloner-template) | rebuilding content sites with parallel builder agents into Next.js | no WebGL route, no rebrand mode, no motion gate |
| [claude-skill-web-clone](https://github.com/Jane-xiaoer/claude-skill-web-clone) | rigorous real-source method, WebGL reverse engineering, design DNA | no parallel builders, no packaged install, no JavaScript motion gate |
| **Ditto** | the method of the last one, the builders of the one above, plus measured DNA, rebrand, `ditto run` and a curve-level motion gate | see the limits below |

Ditto vendors the engine of claude-skill-web-clone and borrows the builder pattern of ai-website-cloner-template, both MIT. Credit in [Credits](#credits).

## Known limits

- **It needs a reference.** Building a site from nothing is out of scope.
- **It will not rip proprietary 3D meshes.** It captures shaders and scene parameters, and points to generating your own equivalent asset ([`references/higgsfield-3d-route.md`](references/higgsfield-3d-route.md)).
- **The freeze is same-origin by default.** Assets from other hosts are listed in `mirror-manifest.json` and only saved with `--also-hosts` or `--all-hosts`. The report slider shows what a freeze missed.
- **JavaScript motion needs a trigger.** `ditto verify --mode js` replays a click or a class; motion tied to scroll position or pointer input still needs a scripted interaction.
- **Colour roles from dembrandt are inferences.** The values are measured; whether a colour is "primary" is a guess to check against the screenshots.
- **Logged-in pages and bot walls are out of scope.** Ditto does not bypass either.
- **Tested here on Windows 11 with Node 24 and Playwright 1.66.** macOS and Linux should work (plain Node + Playwright) but are not covered by this repo's runs yet.

## Development

```bash
npm test               # offline unit tests
npm run test:e2e       # browser tests against local fixtures
claude plugin validate .
```

## Credits

- **[Jane-xiaoer/claude-skill-web-clone](https://github.com/Jane-xiaoer/claude-skill-web-clone)** (MIT): the engine and the real-source-first method. Most of `scripts/` and `references/` are vendored from it.
- **[JCodesMore/ai-website-cloner-template](https://github.com/JCodesMore/ai-website-cloner-template)** (MIT): the parallel builder dispatch for content sites.
- **[dembrandt](https://github.com/dembrandt/dembrandt)** (MIT): optional, measures the design tokens behind `ditto brand`.
- **[GSAP](https://gsap.com)**: dev dependency, used only by the local test fixtures.

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
