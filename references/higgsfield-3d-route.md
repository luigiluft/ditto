# WebGL route: your own 3D asset via Higgsfield (what the upstream web-clone methodology does not do)

When the target uses a proprietary 3D mesh (`.glb`/`.drc` Draco in the bundle, a heavy Three.js/R3F scene), you
**cannot and should not** rip their mesh (obscure, slow, the wrong side of copyright). The upstream methodology knows
how to **reverse the recipe** (shaders, lighting, physics through `effect-extraction.md` + the SOURCE/PARTIAL/GUESS
gate) but explicitly **does not generate or export the 3D asset**. That is its gap #3.

This is the piece this skill adds: **extract the target's recipe → generate an equivalent asset of your own with
Higgsfield → apply your own material in the engine.**

Validated on a real glass-crystal hero (a client landing page). Total cost: **22 credits ≈ US$ 0.86** on the annual
Plus plan (~$0.039 per credit).

## The 4 steps

1. **Concept render**: `mcp__higgsfield__generate_image`, model `nano_banana_pro`, 1:1, 1k (**2 credits**). Golden
   rules for the prompt (what the 3D reconstructor needs): **ONE object, centred, plain neutral background, no text,
   soft diffuse light, light contact shadow.** A template that worked:
   > *"A single sculpted [SHAPE], standing upright and centered. Hand-carved organic facets — slightly irregular
   > planes, chipped bevel edges, fine internal fractures catching the light. Frosted translucent glass fading to
   > clear, faint warm [COLOR] tint. Seamless light-grey studio background, soft diffuse lighting, gentle contact
   > shadow. Product photography, photorealistic, no text, no other objects."*
2. **Conversion**: `mcp__higgsfield__generate_3d`, model `image_to_3d`, `media` = the image's job_id (**20 credits**;
   always `get_cost:true` first). The default `should_texture:false` = **pure geometry**, which is what you want for
   your own material. Output: a GLB of ~800 KB / ~30k triangles.
3. **Validate**: `glTF` v2 magic bytes + a sanity viewer (three + GLTFLoader + glass material + local PMREM) BEFORE
   integrating. Never integrate blind.
4. **Integrate** (Three/R3F), 2 gotchas EVERY time:
   - **normalise by bounding box** (`scale = 2.2/maxDim`): units come out arbitrary;
   - **fix the axis**: the longest axis may come out on Z/X; rotate it to Y.
   - Material: `MeshTransmissionMaterial` (drei) with `chromaticAberration ~0.5` = glass with dispersion and no
     custom shader.

## Scene lessons (each paid twice, from the real hero)

- **Transmission glass over a plain background reads as OPAQUE**: give it something to refract (a gradient backdrop +
  contrast bars + glows). With an orbiting camera → a **cylindrical** backdrop (`BackSide`), not a plane.
- Text on a cylinder texture seen from inside is **mirrored** → `texture.repeat.x = -1`.
- drei's `Environment preset` = a CDN that **goes down and freezes the whole Suspense** → always a local HDRI
  (`files="./studio.hdr"`, Poly Haven CC0 1k ≈ 1.5 MB).
- **Headless verification of R3F in a background tab does NOT work** (a frozen rAF delays mount/Suspense): the real
  test of a multi-phase animation needs the tab IN FOCUS. This applies to the verify gate (do not trust a
  background-tab screenshot of an animated WebGL scene).

## When NOT to use this route

- Static target (Astro/Vite SSG) with WebGL: the asset is already in the public bundle → `mirror-site.mjs` downloads
  everything (including runtime-fetched `.glb`/`.sog`/`.wasm`). That is a true 1:1 clone; no new asset needed.
- You only need the *look* of a simple object (glass sphere, plane) → `MeshTransmissionMaterial` alone delivers it;
  do not spend credits.
