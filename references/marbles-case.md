# Flagship case · Glass Marbles (the real architecture vs AI invention)

Source: https://chiuhans111.github.io/marbles/ · author Hans Chiu · single file, 1067 lines · license **NONE**.
This is the condensed version for the skill; the full line-by-line teardown lived in the clone project's TEARDOWN.md.

## The real architecture in one sentence

One full-screen WebGL fragment shader computes ray-sphere intersections **analytically (the quadratic `b*b-c`)**, runs
up to 4 refraction/reflection iterations and encodes the optical result as a **displacement-map PNG** (RG = pixel
displacement, B = Fresnel value); an SVG `<filter>` with `feDisplacementMap(scale=200)` then uses that map to distort
**the real, live, interactive page DOM** (background blocks + title text).

> The glass marble you drag is a lens, and behind the lens is this page's HTML. WebGL never touches DOM pixels; the
> refraction is done by the SVG filter. Physics and audio are hand-written with zero libraries.

## The pillars (key facts of the real implementation)

1. **WebGL optics**: analytic sphere intersection (not ray-marching); refraction index N=1.3, 4 iterations; Fresnel
   `0.05+0.95*pow(1-cosθ,2.0)` (exponent 2, not Schlick's 5); 2 inner bubbles + a paraboloid coloured core +
   Beer-Lambert volume absorption; **one shader reused through `u_mode` (0 refraction / 1 reflection / 2 foreground
   highlight / 3 shadow)**; displacement encoding `DISPLACEMENT_SCALE=200`, strictly matched on the SVG side.
2. **SVG filter compositing**: 4 canvases (1 main + 3 off-screen); every frame the off-screen images go through
   `toDataURL` into `<feImage>`. The real chain: shadow `feGaussianBlur(8)` → `feBlend multiply` onto the DOM →
   refraction `feDisplacementMap` → reflection `feDisplacementMap` → `feGaussianBlur(2)` → the reflection map's B
   channel (Fresnel) through `feColorMatrix` as an alpha mask → two `feComposite` steps. The refracted `SourceGraphic`
   is the `#container` that carries `filter:url(#marble-filter)`.
3. **Physics**: hand-written, `mass=r³`, gravity 0.8, 3D elastic collisions (restitution 0.8, solved only when
   approaching), ground restitution 0.55 + micro-bounce zeroing, quaternion rolling, drag lift targetZ=200;
   `settleFrames` stops rendering entirely at rest.
4. **Audio**: procedural Web Audio synthesis (zero files), base frequency `800+(60-r)*20` + 5 overtones, volume follows
   collision speed.

## ⚠️ Where the AI analysis went wrong (a cautionary example; remember these failure types)

The **conceptual skeleton** of the AI-written clone analysis was mostly right (8 steps, the three pillars pointed the
right way), but **the "clone code blocks" attached to it were almost entirely invented**:

| Invented | Truth | Failure type (general warning) |
|---|---|---|
| ray-marching + SDF + `MAX_STEPS=100` + 6-sample finite-difference normals | Analytic intersection, normal `normalize(rp-center)` | **Do not assume a refraction demo uses ray-marching**: spheres have a closed form, and many demos use it because it is fast and exact |
| `sampler2D uBackground` sampling the DOM as a texture | The shader never reads the background; refraction goes to SVG through the displacement map | **The GPU↔DOM layering was inverted**, and the core architectural idea was lost |
| `feBlend screen` + a single displacement + `feComposite over` for shadows | Double displacement + Fresnel mask + multiply shadow | **Second-hand filter chains cannot be trusted; check node by node against the real source** |
| `MARBLE_COUNT=5`, arrays sized 10 | Hard-coded 2 | Even the constants were guessed |
| Screen-centred NDC coordinates | Top-left pixels + Y flip | Coordinate conventions entirely made up |

**Lesson**: an AI-written "clone blueprint" = borrow its skeleton of ideas, **copy not a single line of its code
blocks**, check everything against the real source. This is where the skill's first rule comes from.
