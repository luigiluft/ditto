# Playbooks for complex sites

For L4-L6 sites: turn "it looks complicated" into a path you can execute.

## L4 motion-heavy brand site

1. `recon-site.mjs` captures screenshots at three widths, sections, and video/canvas counts.
2. Record the scroll-library signals: GSAP / Lenis / ScrollTrigger / Locomotive.
3. Split the page into five kinds: hero, scroll narrative, video masks, hover, transitions.
4. Reproduce the rhythm and the visual grammar first; micro-interactions may be approximated, but every difference
   goes into `CLONE_REPORT.md`.
5. Run `anim-inventory.mjs` to list what really moves, and `anim-verify.mjs` on each motion that matters
   (JavaScript-driven tweens such as GSAP included).
6. Score the hero and key scroll positions with `visual-diff.mjs`.

## L5 WebGL / Canvas / Three.js

1. Look for the real source, source maps and public repos first; only then reverse the bundle.
2. `recon-site.mjs` records canvas sizes, counts and framework signals.
3. `sourcemap-hunt.mjs` tries to download source maps.
4. Split into technical pillars: rendering, shaders, post-processing, physics, interaction, audio, asset loading.
5. Never write a complex shader blind; build the smallest runnable scene first, then add materials, lighting and
   post-processing one at a time. `shader-harvest.mjs` and `scene-dump.mjs` capture the real shaders and scene.
6. Interaction must be verified by real browser actions or screenshot/video evidence, never by reading code alone.

## L6 SaaS / e-commerce / logged-in systems

By default only the presentation layer and demo flows are cloned; real accounts, payment, orders and permissions are
not promised.

1. For pages behind a login, confirm authorisation and privacy boundaries first.
2. `network-capture.mjs` saves XHR/fetch responses as fixtures.
3. Split the endpoints into: content, search and filters, user state, transactions/writes.
4. Content endpoints can be replaced by local JSON; transaction/write endpoints only get mocked success/failure states.
5. Keep the empty, loading, error and no-permission states; do not build only the happy path.
6. `audit-clone.mjs` scans external links, leftover original branding and tracking scripts.

## Multi-page / CMS / corporate sites

1. Capture the sitemap, navigation, footer and main templates first.
2. Reproduce only representative templates: home, list, detail, search/filter, contact.
3. Generate repeated content from data files; do not hand-write page after page.
4. The CMS back office is not cloned; if editing is needed, use local JSON/Markdown instead.

## Success criteria

- Complete evidence of the original: screenshots, recon JSON, network list, asset list.
- The clone runs locally; console and page errors are at zero or explained.
- `CLONE_REPORT.md` scores structure, visuals, interaction, responsiveness and functional scope.
- `CLONE_AUDIT.md` shows no tracking scripts, no leftover original branding, no unexplained foreign copy or link risk.
- What cannot be done (real back end, proprietary APIs, copyrighted assets) is stated as an explicit boundary.
