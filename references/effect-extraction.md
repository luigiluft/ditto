# Evidence discipline for effect extraction + the baseline gate (WebGL/Canvas reverse engineering)

`reverse-engineering.md` covers "how to read a rendering architecture"; this file covers **how not to fool yourself
while reverse-engineering an effect**, and the fallback when the real source cannot be found. Three parts:
**evidence levels → no-compensation → the baseline-first gate**.

> The discipline is inspired by [lixiaolin94/skills · web-shader-extractor](https://github.com/lixiaolin94/skills)
> (that repository has no LICENSE, so all rights are reserved by default: **only the method concepts are borrowed
> here, rewritten in this skill's own words; none of its code or text is copied**). It shares the first rule of this
> skill, "real source first", and turns "cite the line" into a systematic evidence regime.

## 1. Evidence levels (tag every claim)

When writing a TEARDOWN, tag every key fact about the render pipeline with a level. **Untagged means the lowest level.**

| Tag | Meaning | Examples |
|---|---|---|
| `SOURCE` | Direct, hard evidence bound to the target | Public source lines, modules restored from a source map, runtime object dumps, captured shader/WGSL text, frame captures, hashed network response bodies |
| `PARTIAL` | A handle for the next probe, not yet conclusive | Class/function/field names, minified bundle slices, framework objects, a shader without its uniforms, passes or input state |
| `GUESS` | A reconstructed value without direct evidence | Visual fitting, inference from names, defaults, hand-tuned magic numbers, any behaviour restored because it "looks right" |

- **Untagged = GUESS.** Do not let unproven things slip into "known".
- This institutionalises the marbles lesson ("the AI invented ray-marching where the code used analytic
  intersection"): **any GUESS-level implementation must be upgraded to SOURCE before it is copied.**

## 2. No-compensation (do not hide a misunderstanding with tuning)

> **Never** change brightness, speed, position or noise values to make the output "look right" in order to hide a
> real error in timing, colour, FBOs, resources, coordinate systems or the state model.

- A fitted constant that makes the output look closer → **it is still a GUESS**; write down which evidence would upgrade it.
- Wiring facts (pass order, coordinate transforms, time units, input coupling) **are not right just because the
  picture looks right**; trace each one to evidence on its own.
- Same old rule as the rest of the skill: write down what you could not verify; **never fake "the drag worked"**.

## 3. The baseline-first gate (reproduce first, refactor later)

The **most common mistake** when reverse-engineering an effect is to dig, rewrite and beautify at the same time,
ending up with something that neither looks like the original nor explains which step went wrong. Use gates instead:

```
locate the render surface → capture the minimal truth → RAW REPLAY (smallest faithful repro) → ✅ BASELINE frame check passes
                                                                                              ↓ only after it passes
                                                                                        PROJECTIZE (editable project) → PACKAGE
```

- **RAW REPLAY**: use the captured draw calls, shaders, uniforms and vertex data to build a runnable reproduction that
  is **as small and as unchanged as possible**: no optimisation, no framework swap, no parameter changes.
- **BASELINE gate**: the RAW REPLAY must match the original frame by frame (or over several sampled frames) before it
  passes. **No refactoring before this gate passes.**
- After the gate, PROJECTIZE: move to maintainable code (raw WebGL / Three.js TSL / Babylon and so on), still tagging
  the evidence level everywhere.
- Three honest end states: `DONE_BASELINE_VERIFIED` (reproduced and verified) / `DONE_PROJECTIZED` (turned into a
  project) / `DONE_BASELINE_WITH_GAPS` (reproduced with documented gaps).

## 4. When the real source cannot be found: runtime capture

The first move is always "look for the real source on GitHub or in source maps". But **effect sites are often
sourceless and minified to the bone**. Do not fall back to "write what it looks like" (that is GUESS); go to the
**rendering boundary and capture the runtime truth**:

- Intercept the WebGL/WebGPU context: the actual draw calls, bound programs, compiled shader sources, uniform values,
  FBO/texture sizes, blend/depth state.
- Tools: spector.js-style frame capture, patching the `WebGLRenderingContext` prototype to log calls,
  `getShaderSource` for compiled shaders, a preload script that installs hooks before page scripts. In this skill,
  `scripts/shader-harvest.mjs` and `scripts/scene-dump.mjs` do this.
- What you capture counts as `SOURCE`: it is the new "real source" and feeds the baseline-first flow.

## 5. When to delegate to web-shader-extractor

If you have `web-shader-extractor` installed (the skill in `npx skills add lixiaolin94/skills`), **delegate the effect
part to it in the cases below and keep this skill as the entry point**:

- the site is a WebGL/WebGPU/heavy Canvas effect and neither GitHub nor source maps give the real source;
- you need runtime frame capture, frame-by-frame comparison, or shader/uniform-level extraction;
- you want the full gated flow of "baseline reproduction first, separate projectization later".

When the delegated output (smallest reproducible baseline + evidence pack) comes back, **merge it into
`~/projects/website-clones/<site>-clone/`**, complete NOTES/TEARDOWN as described in `deliverables.md`, and continue
with Step 5 (verify) and Step 6 (replace).

Not having it installed changes nothing: the discipline in the four sections above works on its own;
web-shader-extractor only turns section 4's capture machinery into a ready-made tool.

## How it connects to the other outputs

- Every item in "A. Real technical teardown" of TEARDOWN.md gets an evidence tag (`SOURCE`/`PARTIAL`/`GUESS`).
- "B. Check of second-hand analysis" already exists to catch GUESS posing as SOURCE; same standard.
- Keep the baseline reproduction in `<site>-clone/RECON/baseline/`, next to the original screenshots, as hard evidence.
