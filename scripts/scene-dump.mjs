// scene-dump — dumps the target's three.js scene graph: every mesh, every material with ALL its parameters, lights
// and cameras. Turns magic numbers (transmission, ior, thickness, fov) from GUESS into SOURCE.
//
// Mechanism: three.js checks the global `__THREE_DEVTOOLS__` in the WebGLRenderer and Scene constructors and, if it
// exists, dispatches a CustomEvent('observe') carrying the instance. Defining that global BEFORE load makes the
// target hand over its scene voluntarily. It works on minified bundles, because the check is by global name, not by
// export.
//
// Usage:  node scene-dump.mjs --url <url> --out RECON --label original [--headed]
// Output: <out>/<label>-scene.json
//
// Acceptance gate: `pass` needs >= 1 scene with >= 1 object. On glass/ice targets, also check that a material with
// `transmission` > 0 shows up.
//
// LIMIT: reads PARAMETERS, never meshes. Step 6 of the SKILL (generate your own 3D asset via Higgsfield instead of
// ripping it) still applies.
import { loadPlaywright, launchChromium } from "./lib/playwright-loader.mjs";
import { isMain, runMain } from "./lib/is-main.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const MAX_OBJECTS = 2000; // cap per scene; truncation is reported, never silent

// Installed before any of the target's scripts.
function installDevtoolsHook() {
  const target = new EventTarget();
  window.__DITTO_THREE__ = { scenes: [], renderers: [] };
  target.addEventListener("observe", (event) => {
    const it = event.detail;
    if (!it) return;
    if (it.isScene) window.__DITTO_THREE__.scenes.push(it);
    else if (it.isWebGLRenderer) window.__DITTO_THREE__.renderers.push(it);
  });
  window.__THREE_DEVTOOLS__ = target;
}

// Runs in the page context: turns live three.js objects into plain JSON.
function serializeScenes(maxObjects) {
  const store = window.__DITTO_THREE__;
  if (!store) return { available: false };

  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? Number(v.toFixed(6)) : undefined);
  const vec = (v) => (v ? [num(v.x), num(v.y), num(v.z)] : undefined);

  const value = (v, key) => {
    if (v == null) return undefined;
    const t = typeof v;
    if (t === "number") return num(v);
    if (t === "boolean") return v;
    if (t === "string") return key === "uuid" ? undefined : v;
    if (v.isColor) return "#" + v.getHexString();
    if (v.isVector2 || v.isVector3) return vec(v);
    if (v.isTexture) {
      const img = v.image || {};
      return { texture: v.name || img.currentSrc || img.src || "(inline)", w: img.width, h: img.height };
    }
    return undefined;
  };

  // Object.keys does NOT see prototype accessors, and three.js defines several material props that way. Without
  // this list the dump reports "no transmission" on a material that has it, which is exactly the number you want.
  const FORCED = [
    "transmission", "ior", "thickness", "dispersion", "attenuationDistance",
    "roughness", "metalness", "clearcoat", "clearcoatRoughness", "sheen",
    "iridescence", "specularIntensity", "envMapIntensity", "emissiveIntensity",
    "opacity", "transparent", "side", "depthWrite", "depthTest", "wireframe",
  ];

  const material = (m) => {
    const out = { type: m.type, name: m.name || "" };
    for (const k of Object.keys(m)) {
      const v = value(m[k], k);
      if (v !== undefined) out[k] = v;
    }
    for (const k of FORCED) {
      if (k in out) continue;
      const v = value(m[k], k);
      if (v !== undefined) out[k] = v;
    }
    // ShaderMaterial: the scalar uniforms ARE the effect's magic numbers.
    if (m.uniforms) {
      const u = {};
      for (const k of Object.keys(m.uniforms).slice(0, 80)) {
        const v = value(m.uniforms[k] && m.uniforms[k].value, k);
        if (v !== undefined) u[k] = v;
      }
      if (Object.keys(u).length) out.uniforms = u;
    }
    return out;
  };

  const geometry = (g) => ({
    type: g.type,
    vertices: g.attributes && g.attributes.position ? g.attributes.position.count : undefined,
    indexed: !!g.index,
    attributes: g.attributes ? Object.keys(g.attributes) : [],
  });

  const node = (o) => {
    const out = { type: o.type, name: o.name || "", visible: o.visible };
    const p = vec(o.position); if (p) out.position = p;
    const s = vec(o.scale); if (s) out.scale = s;
    if (o.isMesh || o.isPoints || o.isLine) {
      if (o.geometry) out.geometry = geometry(o.geometry);
      if (o.material) {
        out.material = Array.isArray(o.material) ? o.material.map(material) : material(o.material);
      }
    }
    if (o.isLight) { out.color = value(o.color); out.intensity = num(o.intensity); }
    if (o.isCamera) { out.fov = num(o.fov); out.near = num(o.near); out.far = num(o.far); }
    return out;
  };

  const scenes = store.scenes.map((scene) => {
    const objects = [];
    let total = 0;
    scene.traverse((o) => { total++; if (objects.length < maxObjects) objects.push(node(o)); });
    return { name: scene.name || "", total, truncated: total > objects.length, objects };
  });

  return {
    available: true,
    renderers: store.renderers.length,
    scenes,
  };
}

const USAGE = "Usage: node scene-dump.mjs --url <url> [--out RECON] [--label original] [--width 1440] [--scroll-frac 0.5] [--dwell 6000] [--headed]";

async function main() {
  const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
  const url = arg("url");
  const out = arg("out", "RECON");
  const label = arg("label", "site");
  const width = parseInt(arg("width", "1440"), 10);
  const headed = process.argv.includes("--headed");
  if (process.argv.includes("--help") || process.argv.includes("-h")) { console.log(USAGE); process.exit(0); }
  if (!url) { console.error(USAGE); process.exit(1); }

  mkdirSync(out, { recursive: true });

  const chromium = loadPlaywright().chromium;
  const browser = headed
    ? await chromium.launch({ headless: false })
    : await launchChromium(chromium);
  const page = await browser.newPage({ viewport: { width, height: 900 } });

  await page.addInitScript(installDevtoolsHook);
  // networkidle never settles on a target with analytics.
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(4000); // the heavy chunk downloads and builds the scene

  // Scrolling gives on-demand scenes a chance to appear. The POSITION matters: a scene for a specific section is
  // only created when that section enters the viewport, so always dumping mid-page lets the dump "prove" two pages
  // are equal without ever seeing the section in question. `--scroll-frac` aims at the section; small steps,
  // because a single jump does not fire IntersectionObserver.
  const frac = parseFloat(arg("scroll-frac", "0.5"));
  const targetY = await page.evaluate((f) => (document.documentElement.scrollHeight - innerHeight) * f, frac);
  for (let y = 0; y <= targetY; y += 400) {
    await page.evaluate((v) => window.scrollTo(0, v), y);
    await page.waitForTimeout(220);
  }
  await page.evaluate((v) => window.scrollTo(0, v), targetY);
  await page.waitForTimeout(parseInt(arg("dwell", "6000"), 10));

  const dump = await page.evaluate(serializeScenes, MAX_OBJECTS);
  await browser.close();

  if (!dump.available) {
    console.error("FAIL: the probe did not install.");
    process.exit(1);
  }

  const objects = dump.scenes.reduce((n, s) => n + s.objects.length, 0);
  const truncated = dump.scenes.filter((s) => s.truncated).length;
  const materials = dump.scenes.flatMap((s) => s.objects.flatMap((o) =>
    o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []));
  const transmissive = materials.filter((m) => typeof m.transmission === "number" && m.transmission > 0).length;
  const pass = dump.scenes.length > 0 && objects > 0;

  writeFileSync(join(out, `${label}-scene.json`), JSON.stringify({
    url, label, pass, renderers: dump.renderers,
    sceneCount: dump.scenes.length, objects, materials: materials.length, transmissive,
    scenes: dump.scenes,
  }, null, 2));

  console.log(
    `scene[${label}] scenes=${dump.scenes.length} renderers=${dump.renderers} ` +
    `objects=${objects} materials=${materials.length} transmissive=${transmissive} ` +
    `gate=${pass ? "PASS" : "FAIL"}`,
  );
  if (truncated) console.warn(`WARNING: ${truncated} scene(s) truncated at ${MAX_OBJECTS} objects.`);
  if (!pass) console.error("FAIL: no three.js scene observed; the target is not three.js, or the global was defined too late.");
}

if (isMain(import.meta.url)) runMain("scene-dump", main);
