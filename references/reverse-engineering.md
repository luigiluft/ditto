# Reverse-engineering WebGL/Canvas-heavy front ends

Use this when recon finds a WebGL/Canvas/Three.js-heavy site (`window.THREE` exists, several `<canvas>` elements, or
`<script type="x-shader/*">`).

> This file covers **how to read a rendering architecture**. The **evidence discipline** for reverse engineering
> (SOURCE/PARTIAL/GUESS levels, no-compensation, the baseline-first gate) and **runtime capture when there is no
> source** are in `effect-extraction.md`. Use the two together.

## General teardown steps

1. **Get the single-file source first.** Many demo sites are fully self-contained in one HTML file (GitHub raw /
   view-source); do not rush to Playwright.
2. **Count canvases, read the SVG defs, grep for shaders**: how many `<canvas>`? Any `<filter>`? Where are the shader
   scripts? These three decide the rendering architecture.
3. **Work out "what the WebGL is computing"** (this decides whether to trust second-hand analysis):
   - grep `texture2D` / `sampler2D` → it samples textures / framebuffers
   - grep `for` loops with `+= dS` / `map(` / `MAX_STEPS` → ray-marching (stepping)
   - grep `b*b` / a discriminant / `sqrt(` + a quadratic → **analytic intersection** (closed form, common for spheres and planes)
   - ⚠️ Do not assume ray-marching by instinct: refractive-glass demos often use analytic sphere intersection.
4. **Find the GPU↔DOM bridge**: if the WebGL canvas is not shown directly but goes through `toDataURL` / feeds a
   `<feImage>` / `feDisplacementMap`, it is generating a **data map** (displacement / normals / depth) for another
   layer. This is a hallmark of advanced front ends, and the layer second-hand analyses most often get backwards.
5. **Read physics and audio separately**: usually pure JS modules decoupled from rendering, verifiable on their own.

## Transferable advanced patterns worth keeping

- **Displacement-map refraction of the DOM**: an off-screen WebGL pass produces a PNG with RG = displacement and B = an
  auxiliary value; an SVG `<feDisplacementMap scale=N>` uses it to distort real HTML. The `scale` on the GPU side and
  the SVG side must match. It enables liquid glass, magnifiers, ripples, any "lens over the page" effect, and **what
  gets refracted is the live, interactive DOM**, something Three.js `MeshPhysicalMaterial(transmission)` cannot do (it
  gives the "glass ball look", not "refract the whole page").
- **One shader + a mode uniform for many jobs**: refraction, reflection, shadow and foreground share one fragment
  shader and branch on `u_mode`. Less code, fewer compiles.
- **Lower-resolution auxiliary data + skip frames when idle**: the eye is insensitive to the resolution of
  displacement/reflection/shadow maps → render at 1/2 or 1/4. When objects rest → stop rendering entirely
  (settleFrames). Standard performance practice on heavy front ends.
- **A full-screen triangle instead of a quad**: 3 vertices `[-1,-1, 3,-1, -1,3]` cover the screen and save a diagonal.

## Choosing the clone path

- **1:1 is possible and the license allows it** → take the real source and change copy, colours and parameters
  (keeping a single-file native site byte for byte is the most faithful).
- **You want a similar effect and exactness does not matter** → find a similar open-source template and swap the
  content (for example awesome-threejs). But **switching implementation often loses the site's core mechanism** (in the
  marbles case, "refracting the real DOM"); confirm first whether that mechanism is the selling point the user wants.
- **Site-specific maths (intersection formulas, magic numbers) must be rewritten when moved**: changing an analytic
  "sphere" intersection to another shape needs a new formula (or, only then, SDF/ray-marching); hand-tuned refraction
  index, Fresnel coefficients and absorption need retuning for a new material.

## Verification (hard requirement)
Start a local server → open it in the browser → capture the console (no JS or WebGL compile errors) → compare
screenshots with the original. Write down honestly what could not be verified: for example, a synthetic Playwright
PointerEvent has `isTrusted=false` and may not trigger the drag hit logic. **Write it in NOTES; never fake "the drag
worked".** For physics sites, "two loads start from different initial states" is indirect proof that the engine runs.
