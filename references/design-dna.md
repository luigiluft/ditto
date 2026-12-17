# Design DNA · a structured design-identity layer (for visual clone and content remix)

Turns "make it feel like that site" from a vague feeling into **a JSON spec you can version, reuse and compare**.
Used in the "visual clone" and "content remix" modes: after recon and before building, produce one more file,
`design-dna.json`, so that Step 6 ("replace it with your own content") has something to stand on: **keep the DNA,
swap the content**.

> Method and schema adapted from [zanwei/design-dna](https://github.com/zanwei/design-dna) (MIT), trimmed to this skill.

## ⚠️ Where it applies (read first)

Design DNA aims at **"an approximate style"**: it produces "a new site in the same style", not a byte-for-byte copy.
That runs **opposite** to this skill's first rule, "real source first / byte-for-byte fidelity". So:

| Mode | Use the DNA? |
|---|---|
| Faithful clone (real source found / single-file native site / byte-for-byte WebGL) | **No.** The real source is the truth; do not dilute it into an "approximation" |
| Visual clone (reproduce the look, simplify the implementation) | **Yes.** The DNA is the main output of this path |
| Content remix (keep information architecture, rhythm and visual grammar; swap in your content) | **Yes.** The DNA defines "what to keep"; the content is free to change |

In one sentence: **the DNA is for "building my own site", not for "copying it exactly".**

## Three layers

The DNA JSON has three layers, for "measurable / perceived / special rendering":

1. **`design_system`**: measurable tokens: color / typography / spacing / layout / shape / elevation / iconography / motion / components
2. **`design_style`**: subjective perception: aesthetic (mood/genre/era) / visual_language / composition / imagery / interaction_feel / brand_voice_in_ui
3. **`visual_effects`**: rendering beyond ordinary CSS: background / particles / 3d / shader / scroll / text / cursor / image / glass-neu / canvas / svg

`design_system` becomes CSS variables directly; `design_style` guides subjective choices; `visual_effects` decides
whether Canvas/WebGL/GSAP is needed and hands over to this skill's WebGL reverse-engineering branch.

## Three-step workflow

1. **Structure**: read the schema (below, plus the skeleton `dna-scaffold.mjs` produces), decide which dimensions to
   fill and drop the irrelevant ones.
2. **Analyze**: extract from the recon outputs, or let `dembrandt` measure them (see below):
   - Colour: `cssVariables` in `<label>-recon.json` (colour values of `--` variables) + `backgroundColor` / `color` in
     `sections[].style`; primary by area, accent by CTA.
   - Type: the `fonts` array + `sections[].style.fontFamily`, split into heading / body / mono.
   - Spacing and layout: screenshots + `sections[].rect` for rhythm and max width.
   - Effects: `frameworks.three/gsap/lenis` + `canvases` + `counts.canvas` → fill
     `visual_effects.overview.primary_technology` and each `enabled` flag.
   - Style and perception: judge mood, genre, composition and whitespace from the three screenshots (1440/768/390).
   - **Fill every field with a real value, never an empty string**; mark what you cannot fill as `TODO` and say which
     evidence is missing.
3. **Generate**: parse the DNA → generate CSS custom properties → make subjective calls from `design_style` → pick the
   implementation tier from `effect_intensity` (lightweight = CSS/SVG/vanilla; medium = Canvas2D/GSAP/Lottie;
   heavy = Three.js/GLSL/Pixi) → output pages → pour in your own content. **Take real images from the original first
   (with `asset-harvest.mjs`); never redraw approximations with AI.**

## Measured DNA with dembrandt

```bash
npm i -D dembrandt   # MIT; optional
node <skill>/scripts/brand-dna.mjs --url https://<site>/ --out RECON/dna --recon RECON/original-recon.json
```

[dembrandt](https://github.com/dembrandt/dembrandt) (MIT) measures the rendered page: colours with usage counts and
semantic roles, type styles, spacing steps, radii and shadows. `brand-dna.mjs` runs it against Ditto's own Chromium
over CDP (no second browser download, never headed, never its stealth mode, no account sync) and maps the result onto
the schema below. The values are `SOURCE`; the role labels are dembrandt's inference, so check them against the
screenshots (it may call the darkest UI colour "primary" while the CTA colour lands in the palette). Files written:
`dembrandt.json`, `design-dna.json`, `tokens.dtcg.json`, `theme.css` (Tailwind v4) and `DESIGN.md`.

Then `rebrand-theme.mjs --dna RECON/dna/design-dna.json --brand brand.tokens.json --out theme.css` keeps the target's
rhythm and puts your brand in every colour and font role (see `BRAND_TOKENS.md`).

## Scaffold (recon only, no dembrandt)

```bash
node <skill>/scripts/dna-scaffold.mjs \
  --recon ~/projects/website-clones/<site>-clone/RECON/original-recon.json \
  --out   ~/projects/website-clones/<site>-clone/RECON/design-dna.json
```

The script outputs the full DNA skeleton and **pre-fills, best effort,** the fonts, CSS colour variables and
framework/effect signals found by recon; other fields stay `""` (to be completed in Analyze). Without `--recon` it
still runs and outputs an empty skeleton.

## Full DNA JSON fields (adapted from design-dna, MIT)

```json
{
  "meta": { "name": "", "description": "", "source_references": "", "created_at": "" },

  "design_system": {
    "color": {
      "palette_type": "monochromatic | complementary | analogous | triadic | split-complementary",
      "primary":   { "hex": "", "role": "" },
      "secondary": { "hex": "", "role": "" },
      "accent":    { "hex": "", "role": "" },
      "neutral":   { "scale": "", "usage": "" },
      "semantic":  { "success": "", "warning": "", "error": "", "info": "" },
      "surface":   { "background": "", "card": "", "elevated": "" },
      "contrast_strategy": "high contrast | subtle layers | dark-on-light dominant"
    },
    "typography": {
      "type_scale": {
        "display":    { "size": "", "weight": "", "line_height": "", "tracking": "" },
        "heading_1":  { "size": "", "weight": "", "line_height": "", "tracking": "" },
        "heading_2":  { "size": "", "weight": "", "line_height": "", "tracking": "" },
        "heading_3":  { "size": "", "weight": "", "line_height": "", "tracking": "" },
        "body":       { "size": "", "weight": "", "line_height": "", "tracking": "" },
        "body_small": { "size": "", "weight": "", "line_height": "", "tracking": "" },
        "caption":    { "size": "", "weight": "", "line_height": "", "tracking": "" },
        "overline":   { "size": "", "weight": "", "line_height": "", "tracking": "" }
      },
      "font_families": { "heading": "", "body": "", "mono": "" },
      "font_style_notes": ""
    },
    "spacing": { "base_unit": "", "scale": "", "content_density": "compact | comfortable | spacious", "section_rhythm": "" },
    "layout":  { "grid_system": "", "max_content_width": "", "columns": "", "gutter": "", "breakpoints": "", "alignment_tendency": "strict grid | centered | asymmetric | mixed" },
    "shape":   { "border_radius": { "small": "", "medium": "", "large": "", "pill": "" }, "border_usage": "none | subtle 1px | bold borders | only on inputs", "divider_style": "" },
    "elevation": { "shadow_style": "none | soft diffused | hard drop | layered", "levels": { "low": "", "medium": "", "high": "" }, "depth_cues": "shadows | overlapping layers | blur/glass | color intensity" },
    "iconography": { "style": "", "stroke_weight": "", "size_scale": "", "preferred_set": "" },
    "motion": { "easing": "", "duration_scale": { "micro": "", "normal": "", "macro": "" }, "entrance_pattern": "", "exit_pattern": "", "philosophy": "minimal functional | playful bouncy | cinematic | none" },
    "components": { "button_style": "", "input_style": "", "card_style": "", "navigation_pattern": "", "modal_style": "", "list_style": "", "component_notes": "" }
  },

  "design_style": {
    "aesthetic": { "mood": [], "visual_metaphor": "", "era_influence": "", "genre": "", "personality_traits": [], "adjectives": [] },
    "visual_language": { "complexity": "minimal | moderate | rich | maximal", "ornamentation": "none | subtle accents | decorative | heavily ornamented", "whitespace_usage": "", "visual_weight_distribution": "", "focal_strategy": "single hero element | distributed interest | progressive reveal", "contrast_level": "", "texture_usage": "" },
    "composition": { "hierarchy_method": "scale contrast | color weight | spatial isolation | typographic hierarchy", "balance_type": "symmetric | asymmetric | radial | mosaic", "flow_direction": "", "grouping_strategy": "", "negative_space_role": "" },
    "imagery": { "photo_treatment": "", "illustration_style": "", "graphic_elements": "", "pattern_usage": "", "image_shape": "" },
    "interaction_feel": { "feedback_style": "", "hover_behavior": "", "transition_personality": "snappy | smooth glide | bouncy elastic | fade-subtle", "loading_style": "", "microinteraction_density": "" },
    "brand_voice_in_ui": { "tone": "", "formality": "", "cta_style": "direct imperative | friendly invitation | urgent scarcity | subtle suggestion", "empty_state_approach": "", "error_tone": "" }
  },

  "visual_effects": {
    "overview": { "effect_intensity": "none | subtle-accent | moderate | heavy-immersive", "performance_tier": "lightweight | medium | heavy", "fallback_strategy": "", "primary_technology": "CSS only | Canvas 2D | WebGL/Three.js | GSAP | Lottie | SVG SMIL | Pixi.js" },
    "background_effects": { "type": "gradient-animation | noise-field | mesh-gradient | video-bg | generative-art | none", "description": "", "technology": "", "params": { "color_palette": "", "speed": "", "density": "", "opacity": "", "blend_mode": "" } },
    "particle_systems": { "enabled": false, "type": "floating-dots | confetti | snow | fireflies | connected-nodes | custom", "description": "", "technology": "", "params": { "count": "", "shape": "", "size_range": "", "movement_pattern": "", "color_behavior": "", "interaction": "mouse-repel | mouse-attract | click-burst | none", "spawn_area": "" } },
    "3d_elements": { "enabled": false, "type": "hero-model | product-viewer | scene-bg | text-extrusion | abstract-geometry", "description": "", "technology": "", "params": { "renderer": "", "lighting": "", "camera": "", "materials": "", "geometry": "", "post_processing": [], "interaction_model": "" } },
    "shader_effects": { "enabled": false, "type": "noise-distortion | wave | morph | color-shift | custom-GLSL", "description": "", "technology": "", "params": { "uniforms": "", "vertex_manipulation": "", "fragment_output": "", "noise_type": "perlin | simplex | worley | fbm", "distortion": "" } },
    "scroll_effects": { "parallax": { "enabled": false, "layers": "", "depth_range": "", "speed_curve": "" }, "scroll_triggered_animations": { "enabled": false, "trigger_points": "", "animation_type": "fade-up | scale-in | clip-reveal | counter | draw-SVG", "scrub_behavior": "" }, "scroll_morphing": { "enabled": false, "description": "" } },
    "text_effects": { "type": "split-letter-animate | typewriter | glitch | gradient-fill | 3d-extrude | none", "description": "", "technology": "", "params": { "split_strategy": "by-char | by-word | by-line", "animation_per_unit": "", "stagger": "", "effect_style": "" } },
    "cursor_effects": { "enabled": false, "type": "custom-cursor | magnetic-buttons | spotlight | trail | none", "description": "", "params": { "shape": "", "size": "", "blend_mode": "", "trail": "", "interaction_zone": "" } },
    "image_effects": { "type": "hover-distortion | reveal-clip | parallax-tilt | rgb-shift | none", "description": "", "technology": "", "params": { "filter_pipeline": "", "hover_transform": "", "reveal_animation": "", "distortion_type": "barrel | wave | liquid | glitch" } },
    "glassmorphism_neumorphism": { "enabled": false, "style": "glass | neumorphic-light | neumorphic-dark | frosted-layers | none", "params": { "blur_radius": "", "transparency": "", "border_treatment": "", "shadow_type": "", "light_source_angle": "" } },
    "canvas_drawings": { "enabled": false, "type": "generative-lines | interactive-blobs | data-visualization | pattern-fill | none", "description": "", "technology": "", "params": { "draw_method": "", "animation_loop": "", "color_scheme": "", "responsiveness": "", "interaction": "" } },
    "svg_animations": { "enabled": false, "type": "path-draw | morph-shapes | logo-reveal | decorative-loop | none", "description": "", "params": { "animation_method": "", "path_morphing": "", "stroke_animation": "", "filter_effects": "" } },
    "composite_notes": ""
  }
}
```

## Division of labour with the WebGL reverse-engineering branch

- For a site whose `visual_effects` say `heavy-immersive` / `WebGL/Three.js` / `shader_effects.enabled=true`, **do not use
  the DNA to "approximate" that effect**. That is the job of `effect-extraction.md` + `reverse-engineering.md`: reverse
  the real implementation.
- On such sites the DNA only covers the design layer **outside** the effect (colour, type, layout, ordinary motion);
  the effect itself goes through reverse engineering or is delegated to web-shader-extractor.
