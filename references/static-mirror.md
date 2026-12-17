# 1:1 faithful clone of a statically built site: full asset mirror

> Fits: **Astro / Vite SSG / Hugo / Eleventy / any site whose client runtime ships as downloadable static assets**,
> even when it is a heavy WebGL / Canvas / Gaussian-splat front end.
> Does not fit: real server-side rendering or data-driven SPAs (business data behind an API) → use
> `network-capture.mjs` to build API stand-ins instead.

## The key insight (why this reaches 1:1)
On these sites "**the real source is not on GitHub**", but **the deployed static assets are the truth**: HTML + bundles
+ CSS + the binaries fetched at runtime (`.sog`/`.buf`/`.wasm`/`.riv`/fonts/images/video). Mirror them **unchanged** and
serve them from the web root, and you run **the real code with the real assets**, not a rebuild. That is why it can be
1:1 byte for byte, including the original's bugs and quirks.

This extends the "real source first" rule to static sites: **for a static site, "getting the real source" = "mirroring
the whole set of deployed assets"**.

> ⚠️ Decision-tree trap: do not jump to "find the theme in a marketplace" just because you see `astro:true`. That only
> works for sites built on an off-the-shelf open-source theme. **A custom Astro site has no theme to buy**; the answer
> is the full mirror described here.

## Why it needs a real browser scrolling end to end, not grep or wget
- Binaries such as `.buf`/`.sog`/`.riv` are **fetched by JS at runtime as the page scrolls**, and their URLs are often
  **assembled dynamically** in code → grepping the bundle misses them, and `wget --mirror` cannot find them either (it
  only follows static links in HTML).
- The only reliable way: **load in a real browser and scroll from top to bottom**, record every **network request that
  actually happens**, then mirror from that list of real requests.

## One-command script
```bash
node <skill>/scripts/mirror-site.mjs \
  --url https://<site>/ \
  --out ~/projects/website-clones/<site>-clone
```
Outputs:
- `<out>/site/…`: the mirrored **same-origin** assets (paths preserved; directory URLs saved as `index.html`)
- `<out>/own-asset-urls.txt`: list of same-origin assets
- `<out>/third-party.json`: third-party hosts + hints about **webfont CSS that must be self-hosted** (Typekit/Google)
- `<out>/mirror-manifest.json`: every request and its status

The script captures with a real browser scrolling end to end and downloads through the browser's network stack
(cookies, proxy and TUN behave like the page). Add `--all-hosts` to also mirror CDN hosts.

## Manual finish after mirroring (make it run offline 1:1)
The script only moves same-origin assets and rewrites nothing automatically. **Handle third parties by hand from
`third-party.json`**:

1. **Self-host domain-locked fonts (most often Adobe Typekit)**
   A Typekit kit is locked to licensed domains; a remote `@import` on another domain may not render → self-host it:
   ```bash
   # ① fetch the kit CSS (directly; proxies often block typekit)
   curl -sL -A "Mozilla/5.0 …Chrome…" -e "https://<site>/" "https://use.typekit.net/<kit>.css" -o site/typekit/kit.css
   # ② pull the use.typekit.net/af/... font URLs out of the @font-face src in kit.css, download each to site/typekit/fonts/
   #    each font has 3 suffixes: /l=woff2  /d=woff  /a=otf (trust the magic bytes wOF2/wOFF/0x00010000, not the file name)
   # ③ write a local @font-face (relative url, keep the format hints), see below
   ```
   Local `@font-face`:
   ```css
   @font-face{ font-family:"<same name>"; src:url("./fonts/x.woff2") format("woff2"),
     url("./fonts/x.woff") format("woff"), url("./fonts/x.otf") format("opentype");
     font-display:swap; font-weight:<original range>; }
   ```
   Then point the reference to the local copy. **Note that Typekit is often the first line of the main CSS,
   `@import"https://use.typekit.net/<kit>.css"`, not an HTML `<link>`**:
   ```bash
   perl -0pi -e 's{\@import"https://use\.typekit\.net/<kit>\.css"}{\@import"/typekit/kit-local.css"}g' site/_astro/<main>.css
   ```

2. **Remove tracking**: Cloudflare beacon / GA / pixels; cut the exact `<script>`.

3. **Public CDNs (Rive wasm on unpkg, third-party players)**: public CDNs load cross-origin, so they work when the
   local server is online → they can stay remote (they break offline; note it in NOTES). For a fully offline copy,
   mirror them too and rewrite the injection points.

4. **Vimeo/YouTube embeds**: the iframe plays online and not offline → usually not part of the hero; note it in NOTES.

## Serve + verify
```bash
node <skill>/scripts/serve-clone.mjs --dir ~/projects/website-clones/<site>-clone/site --port 8124
# serve from site/ as the web root, so root-relative paths (/_astro, /models …) resolve
```
Then follow SKILL.md Step 5: 0 console errors in the browser + `visual-diff.mjs` against the original. On heavy WebGL
sites, **scroll to each section and screenshot it** (a static full-page screenshot misses GL frames triggered by scroll).

## Worked example: a custom Astro + WebGL studio site (L6)
- 135 same-origin assets (HTML + bundles + CSS + 25 `.buf` geometry/camera animations + 2 `.sog` Gaussian splats +
  a sort wasm + `.riv` + MSDF + fonts + 80+ images)
- The only rewrites: Typekit `@import` → a locally self-hosted font, and the Cloudflare beacon removed
- Result: identical `scrollHeight`, **0 console errors**, hero pixel diff **36 / 1.3M (5/5)**
- Left online: the Vimeo gallery videos and the Rive wasm on unpkg (not core)
