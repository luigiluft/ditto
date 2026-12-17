#!/usr/bin/env node
// mirror-site.mjs — mirrors the full set of deployed assets of a statically built site (Astro / Vite SSG / Hugo
// and so on) for a 1:1 faithful clone.
// Why: on these sites the "real source" is not on GitHub, but the deployed static assets (HTML + bundles + CSS +
//      runtime-fetched .sog/.buf/.wasm/.riv/fonts/images) are the truth. A real browser scrolls the whole page,
//      every real request is captured, and same-origin assets are mirrored by path.
// Usage:
//   node scripts/mirror-site.mjs --url <URL> --out <dir> [--scroll-step 700] [--settle 2500] [--max-ms 90000]
// Output:
//   <dir>/site/...                mirrored same-origin assets (paths kept; directory URLs saved as index.html)
//   <dir>/mirror-manifest.json    every request (same-origin + third-party) and its status
//   <dir>/own-asset-urls.txt      list of same-origin asset paths
//   <dir>/third-party.json        third-party hosts + webfont CSS (typekit/google) that must be self-hosted
// Rule: only assets that were really requested are mirrored; no path is invented. Third-party CDNs (fonts, wasm,
//       video) are only rewritten with --all-hosts / --also-hosts; otherwise handle them from third-party.json.
//       Manual follow-up: self-host domain-locked fonts (typically a Typekit @import) → point the CSS @import to
//       the local copy → remove tracking → serve from site/ as the web root.
//       Full recipe: references/static-mirror.md.

import { loadPlaywright, launchChromium } from "./lib/playwright-loader.mjs";
import { urlToLocalPath, cdnLocalPath, safeDest, isPrivateHost } from "./lib/mirror-paths.mjs";
import fs from "node:fs";
import path from "node:path";

// Telemetry hosts: never mirrored, not even with --all-hosts. Downloading them does not help the clone and puts
// tracking back into the local copy.
const BLOCK_HOSTS = [
  "googletagmanager.com", "google-analytics.com", "analytics.google.com",
  "doubleclick.net", "facebook.net", "facebook.com", "hotjar.com",
  "segment.io", "segment.com", "sentry.io", "clarity.ms", "cookiebot.com",
  // w3.org is NOT a CDN: `http://www.w3.org/2000/svg` is an XML NAMESPACE, an identifier that is never fetched.
  // Rewriting it to a local path breaks the xmlns, the file stops being SVG and every `mask-image` pointing at it
  // resolves as empty, so the element disappears. It cost a whole gallery on a Webflow site.
  "w3.org", "schema.org", "purl.org", "xmlns.com",
];

function parseArgs(argv) {
  const o = { url: "", out: "", scrollStep: 700, settle: 2500, maxMs: 90000, help: false,
              allHosts: false, alsoHosts: [], rewrite: true, referer: "", includeMeshes: false,
              viewports: "1440x900" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") o.help = true;
    else if (a === "--url") o.url = argv[++i] || "";
    else if (a === "--out") o.out = argv[++i] || "";
    else if (a === "--scroll-step") o.scrollStep = parseInt(argv[++i] || "700", 10);
    else if (a === "--settle") o.settle = parseInt(argv[++i] || "2500", 10);
    else if (a === "--max-ms") o.maxMs = parseInt(argv[++i] || "90000", 10);
    // Sites built on Webflow/Framer/Shopify serve ALMOST EVERYTHING from their own CDN. Without this flag the
    // same-origin mirror downloads 1 of 125 requests and does not run offline.
    else if (a === "--all-hosts") o.allHosts = true;
    else if (a === "--also-hosts") o.alsoHosts = (argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--no-rewrite") o.rewrite = false;
    // Many studio CDNs refuse requests without a Referer (hotlink protection) and answer 403; that is what blocked
    // a studio's bundle on a Webflow site. The browser sends this header when it loads the page; we only repeat it.
    else if (a === "--referer") o.referer = argv[++i] || "";
    // The target's 3D meshes are NOT copied (a limit of the skill; step 6 says to generate our own). They are left
    // out by default and whatever was skipped is listed, never silently.
    else if (a === "--include-meshes") o.includeMeshes = true;
    // Responsive sites request DIFFERENT assets per viewport. One Webflow site tested serves WebP textures on
    // desktop and KTX2 on mobile; sweeping only at 1440 leaves the mobile ones out and the preloader hangs on a
    // phone. Sweep several and merge the requests.
    else if (a === "--viewports") o.viewports = argv[++i] || "";
  }
  return o;
}

function usage() {
  console.log(`mirror-site.mjs — full asset mirror of a statically built site (1:1 faithful clone)

  node scripts/mirror-site.mjs --url <URL> --out <dir> [--scroll-step 700] [--settle 2500] [--max-ms 90000]
       [--all-hosts | --also-hosts a.com,b.com] [--referer <URL>] [--viewports 1440x900,390x844@3]
       [--no-rewrite] [--include-meshes]

Fits: Astro / Vite SSG / Hugo / any site whose client runtime ships as downloadable static assets
(heavy WebGL/Canvas front ends included).
Does not fit: real server-side rendering / data-driven SPAs (use network-capture.mjs for API stand-ins).
Recipe and follow-up steps (self-hosted fonts, tracking removal, serving) → references/static-mirror.md`);
}

// URL paths arrive percent-encoded. Saving with a literal `%2C` in the name causes a silent 404: the server
// DECODES the path before looking on disk, so it asks for `...wdth,wght.woff2` while the file on disk is called
// `...wdth%2Cwght.woff2`. Decoding lines the two up; then whatever Windows refuses in a file name is sanitised.
// (decodePath, urlToLocalPath, cdnLocalPath and safeDest live in lib/mirror-paths.mjs.)
const isBlocked = (host) => BLOCK_HOSTS.some((b) => host === b || host.endsWith("." + b));

const args = parseArgs(process.argv.slice(2));
if (args.help || !args.url || !args.out) {
  usage();
  process.exit(args.help ? 0 : 1);
}

const origin = new URL(args.url).origin;
const siteDir = path.join(path.resolve(args.out), "site");
fs.mkdirSync(siteDir, { recursive: true });

const responses = new Map(); // url -> {status, type, ct}
const pw = loadPlaywright();
const browser = await launchChromium(pw.chromium);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });

// One sweep per viewport; the requests of all sweeps go into the same map.
// Format: WIDTHxHEIGHT[@DPR]. The DPR is needed to catch retina srcset: one Webflow site only requests
// `...-p-800.webp` on a 2x screen, and sweeping only at 1x leaves the image broken on phones. deviceScaleFactor is
// a CONTEXT option in Playwright, so each DPR needs its own context.
const viewports = args.viewports.split(",").map((v) => {
  const [size, dpr] = v.trim().split("@");
  const [w, h] = size.split("x").map((n) => parseInt(n, 10));
  return { width: w || 1440, height: h || 900, dpr: parseFloat(dpr || "1") };
});

for (const vp of viewports) {
  const sweepCtx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: vp.dpr,
  });
  const page = await sweepCtx.newPage();
  page.on("response", (resp) => {
    try {
      const h = resp.headers();
      responses.set(resp.url(), { status: resp.status(), type: resp.request().resourceType(), ct: h["content-type"] || "" });
    } catch {}
  });

  console.log(`▸ load + full-scroll capture @${vp.width}x${vp.height} dpr${vp.dpr}: ${args.url}`);
  const before = responses.size;
  await page.goto(args.url, { waitUntil: "networkidle", timeout: args.maxMs }).catch((e) => console.warn("  goto:", e.message));
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y <= total; y += args.scrollStep) {
    await page.evaluate((yy) => window.scrollTo(0, yy), y);
    await page.waitForTimeout(180);
  }
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(args.settle);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(1200);
  console.log(`  +${responses.size - before} new requests in this viewport`);
  await sweepCtx.close();
}

const all = [...responses.entries()].map(([url, m]) => ({ url, ...m }));
const isOwn = (u) => u.startsWith(origin + "/") || u === origin || u === origin + "/";
const ownUrls = all.filter((r) => isOwn(r.url));

// Selection: same-origin always; other hosts only with --all-hosts or --also-hosts, and never telemetry.
const extraUrls = all.filter((r) => {
  if (isOwn(r.url) || !/^https?:/i.test(r.url)) return false;
  let host;
  try { host = new URL(r.url).host; } catch { return false; }
  if (isBlocked(host)) return false;
  return args.allHosts || args.alsoHosts.some((h) => host === h || host.endsWith("." + h));
});

const MESH_EXT = /\.(glb|gltf|fbx|obj|ply|usdz|drc)(\?|$)/i;
const rawTargets = [
  ...ownUrls.map((r) => ({ ...r, rel: urlToLocalPath(r.url, origin) })),
  ...extraUrls.map((r) => ({ ...r, rel: cdnLocalPath(r.url) })),
];
const skippedMeshes = args.includeMeshes ? [] : rawTargets.filter((r) => MESH_EXT.test(r.url));
const targets = args.includeMeshes ? rawTargets : rawTargets.filter((r) => !MESH_EXT.test(r.url));

console.log(`▸ ${all.length} requests captured; ${ownUrls.length} same-origin + ${extraUrls.length} external, downloading…`);
let ok = 0, fail = 0;
const failed = [];
const urlToLocal = new Map(); // original url → local path (for the rewrite)
for (const r of targets) {
  const dest = safeDest(siteDir, r.rel);
  if (!dest) { fail++; failed.push(`unsafe path skipped ${r.rel}`); continue; }
  try {
    const resp = await ctx.request.get(r.url, { headers: { referer: args.referer || args.url } }); // reuses the browser network stack (same cookies/proxy)
    if (!resp.ok()) { fail++; failed.push(`HTTP${resp.status()} ${r.rel}`); continue; }
    const buf = await resp.body();
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    // The file is saved under its DECODED name (the server decodes the path before looking), but the reference
    // written into HTML/CSS/JS must go back ENCODED: a name with a space becomes `.../Photo 2023-Las Vegas.webp`
    // inside an attribute and the space cuts the URL. That is what left a gallery empty.
    urlToLocal.set(r.url, encodeURI("/" + r.rel.replace(/\\/g, "/")));
    ok++;
  } catch (e) {
    fail++; failed.push(`${e.message} ${r.rel}`);
  }
}

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const p = path.join(dir, d.name);
  return d.isDirectory() ? walk(p) : [p];
});

// The long tail of srcset. The browser only requests the variant that viewport + DPR picked, so sweeping screens
// never closes the gap: Webflow declares `-p-500`, `-p-800`, `-p-1080`... and one is always missing, showing up as
// a broken image at one size only. Here we read the URLs DECLARED in HTML/CSS and download them all instead of
// waiting for the browser to ask.
let extras = 0;
{
  const declared = new Set();
  const RE_URL = /https?:\/\/[^\s"'()<>\\]+/g;
  for (const file of walk(siteDir)) {
    if (!/\.(html?|css)$/i.test(path.extname(file))) continue;
    let txt; try { txt = fs.readFileSync(file, "utf8"); } catch { continue; }
    for (const m of txt.match(RE_URL) || []) declared.add(m.replace(/[,;)]+$/, ""));
  }
  for (const u of declared) {
    if (urlToLocal.has(u) || isOwn(u)) continue;
    let host; try { host = new URL(u).host; } catch { continue; }
    if (isBlocked(host) || isPrivateHost(host)) continue;
    if (!(args.allHosts || args.alsoHosts.some((h) => host === h || host.endsWith("." + h)))) continue;
    if (!args.includeMeshes && MESH_EXT.test(u)) continue;
    const rel = cdnLocalPath(u);
    const dest = safeDest(siteDir, rel);
    if (!dest) continue;
    const local = encodeURI("/" + rel.replace(/\\/g, "/")); // same as above: the reference goes back encoded
    if (fs.existsSync(dest)) { urlToLocal.set(u, local); continue; }
    try {
      const resp = await ctx.request.get(u, { headers: { referer: args.referer || args.url } });
      if (!resp.ok()) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, await resp.body());
      urlToLocal.set(u, local);
      extras++;
    } catch { /* variant does not exist: move on */ }
  }
  if (extras) console.log(`▸ +${extras} variant(s) declared in srcset/CSS that the browser never requested`);
}

// Rewrite. Without it the mirror downloads everything and still loads from the CDN, so the copy is neither offline
// nor stable. Only text files are touched; binaries stay intact.
let rewritten = 0, hits = 0;
if (args.rewrite && extraUrls.length) {
  // Longest first, so a short URL never cuts the prefix of a longer one.
  const pairs = [...urlToLocal.entries()].sort((a, b) => b[0].length - a[0].length);
  // Hosts we really downloaded from: only these may become a local prefix.
  const mirroredHosts = [...new Set(extraUrls.map((r) => { try { return new URL(r.url).host; } catch { return null; } }).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  const textExt = new Set([".html", ".htm", ".css", ".js", ".mjs", ".json", ".svg", ".map"]);
  for (const file of walk(siteDir)) {
    if (!textExt.has(path.extname(file).toLowerCase())) continue;
    let txt;
    try { txt = fs.readFileSync(file, "utf8"); } catch { continue; }
    const before = txt;
    for (const [url, local] of pairs) {
      if (!txt.includes(url)) {
        // also try without the query string and in protocol-relative form
        const noQuery = url.split("?")[0];
        const protoRel = noQuery.replace(/^https?:/i, "");
        if (txt.includes(noQuery)) { txt = txt.split(noQuery).join(local); hits++; }
        else if (txt.includes(protoRel)) { txt = txt.split(protoRel).join(local); hits++; }
        continue;
      }
      txt = txt.split(url).join(local);
      hits++;
    }
    // Pass by HOST PREFIX. Exact-URL rewriting misses URLs assembled at runtime: one Webflow site's bundle keeps
    // `https://<studio-host>/rive/` as a base and appends the file name later. The symptom was nasty: the
    // transition's .riv was fetched live, got a 403, and the green overlay stayed over the hero, as if the clone
    // had lost the whole section.
    for (const host of mirroredHosts) {
      for (const pref of [`https://${host}`, `http://${host}`, `//${host}`]) {
        if (!txt.includes(pref)) continue;
        txt = txt.split(pref).join(`/_cdn/${host}`);
        hits++;
      }
    }
    // SRI has to go together with the rewrite. Webflow and similar put integrity="sha384-…" on CDN tags; pointing
    // at a local file, the browser still checks the hash and BLOCKS the resource. The symptom is misleading: the CSS
    // does not apply and the page stretches (on one Webflow site scrollHeight went from 13,577 to 124,550), which
    // looks like a layout bug instead of a blocked resource.
    if (/\.html?$/i.test(file)) {
      // crossorigin stays: harmless on a local file, and font preloads require it.
      txt = txt.replace(/\s+integrity=("|')[^"']*\1/gi, "");
    }
    if (txt !== before) { fs.writeFileSync(file, txt); rewritten++; }
  }
}

// third parties + webfont hints
const thirdHosts = [...new Set(all.filter((r) => !r.url.startsWith(origin)).map((r) => { try { return new URL(r.url).host; } catch { return r.url; } }))];
const webfontCss = all.map((r) => r.url).filter((u) => /use\.typekit\.net\/[a-z0-9]+\.css|fonts\.googleapis\.com\/css/i.test(u));
const outRoot = path.resolve(args.out);
fs.writeFileSync(path.join(outRoot, "mirror-manifest.json"), JSON.stringify(all, null, 2));
fs.writeFileSync(path.join(outRoot, "own-asset-urls.txt"), ownUrls.map((r) => urlToLocalPath(r.url, origin)).sort().join("\n") + "\n");
fs.writeFileSync(path.join(outRoot, "third-party.json"), JSON.stringify({ hosts: thirdHosts, webfont_css_to_selfhost: webfontCss }, null, 2));

console.log(`✅ mirror done: ${ok} ok / ${fail} failed → ${siteDir}`);
if (args.rewrite && extraUrls.length) console.log(`▸ rewrite: ${hits} references in ${rewritten} files → /_cdn/<host>/...`);
if (skippedMeshes.length) {
  console.log(`▸ ${skippedMeshes.length} 3D mesh(es) of the target NOT copied (a limit of the skill; generate your own in step 6):`);
  for (const m of skippedMeshes.slice(0, 8)) console.log(`   · ${m.rel}`);
  if (skippedMeshes.length > 8) console.log(`   · ... ${skippedMeshes.length - 8} more`);
}
// Gate: mirroring 1 file out of 125 requests is this script's silent failure mode on Webflow/Framer/Shopify
// targets. Warn loudly instead of printing "✅".
if (all.length >= 20 && ok < all.length * 0.25) {
  console.warn(`⚠️ ONLY ${ok} of ${all.length} requests were mirrored. The target probably serves from a CDN; run again with --all-hosts.`);
}
if (failed.length) console.log("  ⚠️ failed:\n   " + failed.slice(0, 20).join("\n   "));
console.log(`▸ third-party hosts: ${thirdHosts.join(", ") || "(none)"}`);
if (webfontCss.length) console.log(`▸ webfont CSS to self-host (domain-locked, see static-mirror.md): \n   ${webfontCss.join("\n   ")}`);
console.log(`▸ next: self-host fonts + rewrite the CSS @import + remove tracking → node scripts/serve-clone.mjs --dir ${siteDir} --port 8124 (python3 -m http.server is HTTP/1.0 and loses the race on heavy mirrors)`);
await browser.close();
