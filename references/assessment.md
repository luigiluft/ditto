# Complexity levels and clone scoring

Used before cloning (assessment), after cloning (acceptance) and to explain to the user "how far this site can be cloned".

## Clone modes

| Mode | Goal | When it fits |
|---|---|---|
| Faithful clone | Keep the original source, layout and interaction as far as possible | Legally usable source found, single-file sites, studying advanced front-end techniques |
| Visual clone | Looks close; the implementation inside may differ | No source, commercial sites, content sites, component rebuilds |
| Content remix | Keep the rhythm and visual grammar of the original, swap in the user's own content | Turning a reference site into your own site, brand page or product page |
| Technical teardown | Do not rebuild yet; first confirm the real implementation | WebGL/Canvas, complex interaction, AI analyses that contradict each other |

## Complexity L1-L6

| Level | Type | Typical signals | Usual fidelity | Default boundary |
|---|---|---|---|---|
| L1 | Static HTML/CSS | Little JS, no framework, few pages | 90-98% | Near pixel-level; asset rights are a separate question |
| L2 | CMS / corporate content site | Many pages, CMS-generated, forms, news, regional sites | 70-90% | The front end can be reproduced; the CMS back office is not cloned |
| L3 | React/Vue/Next content front end | Hydration, chunks, routing, content from APIs | 65-90% | Data and APIs can be replaced by local JSON stand-ins |
| L4 | Motion-heavy brand site | GSAP, Lenis, complex scroll, video masks | 50-80% | The key visuals can be reproduced; micro-interactions are often approximated |
| L5 | WebGL/Canvas/Three.js | Shaders, physics, post-processing, GPU resources | 30-95% | High with source; without source, tear down first, then decide |
| L6 | SaaS / e-commerce / logged-in systems | Accounts, payment, orders, permissions, search and recommendations | Presentation layer only | Server-side business logic is not cloned by default |

## Pre-clone assessment template

```markdown
## Pre-clone assessment
- Complexity level:
- Mode: faithful clone / visual clone / content remix / technical teardown
- What can be reproduced at high fidelity:
- What needs an approximation or a substitute:
- What will not be cloned:
- Main risks: license / assets / login state / API / performance / WebGL / responsive
```

## Post-clone score

Each dimension scores 0-5. Only give a score that source code, screenshots or a browser run can back up.

| Dimension | 5 | 3 | 1 |
|---|---|---|---|
| Source evidence | Source or complete static assets found; key claims cite file and line | Runtime recon and asset capture | Mostly eyeballing and inference |
| Structural fidelity | Information architecture, block order and breakpoints all match | Main blocks match; some details merged or dropped | Only the general style survives |
| Visual fidelity | Fonts, spacing, colours and image ratios are very close | Main visuals close; some proportions differ | Clearly a different design |
| Motion / interaction | Scroll, hover, video and Canvas/WebGL behaviour are close | Only the core interactions remain | Essentially static |
| Responsive | Desktop, tablet and phone verified with no misalignment | 1-2 widths verified | Mobile clearly broken |
| Functional completeness | Navigation, forms, media, external links and local run all work | The main browsing path works | Several dead links or errors |
| Content replacement | Swapped to the user's content, with a clear replacement map | Partly reworked; original leftovers remain | Much original copy or branding left |
| Legal / deployment risk | License clear, tracking removed, asset boundaries explicit | Risks recorded but not fully resolved | Risks unclear |

Suggested output:

```markdown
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
```

## Original vs clone table

```markdown
| Module | Original behaviour | Clone implementation | Difference / trade-off | Evidence |
|---|---|---|---|---|
| Hero |  |  |  | screenshot / file:line |
| Navigation |  |  |  |  |
| Core motion |  |  |  |  |
| Content blocks |  |  |  |  |
| Mobile |  |  |  |  |
```
