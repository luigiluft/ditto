// shader-harvest — captures EVERY GLSL shader the target compiles, straight from the source.
// Closes the gap behind the marbles-case error: without it, "which algorithm does the WebGL run?" is always a
// GUESS. With it, it is SOURCE: the exact shader text.
//
// Mechanism: a patch on WebGLRenderingContext/WebGL2RenderingContext .shaderSource applied BEFORE load
// (addInitScript). Every GLSL string the site compiles passes through it.
//
// Usage:  node shader-harvest.mjs --url <url> --out RECON --label original [--headed]
// Output: <out>/shaders/<label>-<hash>.frag|.vert  +  <out>/<label>-shaders.json
//
// Acceptance gate (NOT "it ran without errors"): a heavy WebGL target must return uniqueBody >= 2 and at least
// 1 fragment shader. 0 means the patch came in late, the page did not render, or it is not WebGL. Conclude
// nothing in that case.
import { loadPlaywright, launchChromium } from "./lib/playwright-loader.mjs";
import { isMain, runMain } from "./lib/is-main.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const PREPROCESSOR = /^\s*#(define|extension|version|ifdef|ifndef|endif|else|if)\b.*$/gm;
const PRECISION = /^\s*precision\s+\w+\s+\w+\s*;\s*$/gm;

// Markers of shaders that came READY-MADE from a library: three.js core or a stock post-processing pass. Without
// the second family, an SMAA pass from the `postprocessing` library is classified as authored, and someone goes
// hunting for the target's effect inside third-party code. (A real error: on one production site the largest
// "authored" shader was SMAA.)
const STOCK_MARKERS = [
  // three.js core (chunks already expanded)
  "vViewPosition", "RE_Direct", "PhysicalMaterial", "ReflectedLight",
  "#define STANDARD", "getDistanceAttenuation", "packNormalToRGBA",
  // the `postprocessing` library and classic passes
  "inputBuffer", "AREATEX_", "SEARCHTEX_", "MAX_SEARCH_STEPS", "SMAA",
  "FXAA_", "luminanceMaterial", "depthBuffer",
];

const sha1 = (s) => createHash("sha1").update(s).digest("hex");

// Collapses permutations of the SAME shader. three.js recompiles the same body with different #define blocks per
// material; without this, 140 shaders become 140 nearly identical files and the signal drowns in noise.
export function normalizeGlsl(source) {
  return String(source)
    .replace(PREPROCESSOR, "")
    .replace(PRECISION, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function looksLikeStockShader(source) {
  return STOCK_MARKERS.some((m) => source.includes(m));
}

// GLSL arrives minified on a single line, so a regex anchored on `^` miscounts. No anchor. (A real error:
// `^uniform` reported samplers=0 for a shader with 3 samplers declared on the same line, which led to picking the
// wrong candidate for a test.)
export function countInterface(source) {
  return {
    samplers: (source.match(/\buniform\s+\w*\s*sampler\w+\s+\w+/g) || []).length,
    uniforms: (source.match(/\buniform\s+/g) || []).length,
  };
}

// Groups by normalised body. `uniqueBody` is the number the gate cares about: how many DISTINCT shaders the
// target has, not how many compilations it made.
export function groupShaders(shaders) {
  const byBody = new Map();
  for (const sh of shaders) {
    const bodyHash = sha1(normalizeGlsl(sh.source));
    if (!byBody.has(bodyHash)) byBody.set(bodyHash, []);
    byBody.get(bodyHash).push(sh);
  }
  const groups = [...byBody.entries()].map(([bodyHash, items]) => ({
    bodyHash: bodyHash.slice(0, 12),
    type: items[0].type,
    permutations: items.length,
    bytes: items[0].source.length,
    stock: looksLikeStockShader(items[0].source),
    ...countInterface(items[0].source),
    stackHint: items[0].stack,
    // ids of ALL permutations: pairing finds the file through them.
    ids: items.map((i) => i.id).filter((id) => id !== undefined),
    representative: items[0],
  }));
  // Authored first, and within that the most self-contained first: fewer samplers means easier to replay in
  // isolation at the baseline-first gate.
  groups.sort((a, b) =>
    Number(a.stock) - Number(b.stock) || a.samplers - b.samplers || b.bytes - a.bytes);
  return groups;
}

// Turns the captured (vertexId, fragmentId) pairs into FILE pairs, collapsing programs that use the same pair. This
// is what allows a pure SOURCE replay of a mesh or point shader; without the pair, the vertex shader would have to
// be invented.
export function resolvePrograms(programRecords, idToFile) {
  const seen = new Map();
  for (const p of programRecords) {
    const vertex = idToFile.get(p.vertexId) || null;
    const fragment = idToFile.get(p.fragmentId) || null;
    if (!vertex && !fragment) continue;
    const key = `${vertex}|${fragment}`;
    const hit = seen.get(key);
    if (hit) { hit.links++; continue; }
    seen.set(key, { vertex, fragment, links: 1 });
  }
  return [...seen.values()];
}

// Runs inside the page, before any of the site's scripts.
function installProbe() {
  window.__DITTO_SHADERS__ = [];
  window.__DITTO_PROGRAMS__ = [];
  const typeOf = new WeakMap();     // shader -> "vertex" | "fragment"
  const idOf = new WeakMap();       // shader -> index in __DITTO_SHADERS__
  const attached = new WeakMap();   // program -> [shader]
  const linked = new WeakMap();     // program -> index in __DITTO_PROGRAMS__

  const patch = (proto, glVersion) => {
    if (!proto || proto.__dittoPatched) return;
    proto.__dittoPatched = true;

    const origCreate = proto.createShader;
    proto.createShader = function (type) {
      const shader = origCreate.call(this, type);
      if (shader) typeOf.set(shader, type === this.VERTEX_SHADER ? "vertex" : "fragment");
      return shader;
    };

    const origSource = proto.shaderSource;
    proto.shaderSource = function (shader, source) {
      try {
        const id = window.__DITTO_SHADERS__.length;
        idOf.set(shader, id);
        window.__DITTO_SHADERS__.push({
          id,
          glVersion,
          type: typeOf.get(shader) || "unknown",
          source: String(source),
          // Who compiled it. Separates engine shaders from authored ones.
          stack: (new Error().stack || "").split("\n").slice(2, 5).map((l) => l.trim()).join(" | "),
        });
      } catch {
        // Never break the target page because of the probe.
      }
      return origSource.call(this, shader, source);
    };

    // Pairing: without knowing which vertex shader goes with which fragment shader, replaying a mesh or point
    // shader means inventing the vertex shader, and then it is no longer pure SOURCE.
    const origAttach = proto.attachShader;
    proto.attachShader = function (program, shader) {
      try {
        if (!attached.has(program)) attached.set(program, []);
        attached.get(program).push(shader);
      } catch {
        // idem
      }
      return origAttach.call(this, program, shader);
    };

    const origLink = proto.linkProgram;
    proto.linkProgram = function (program) {
      try {
        const shaders = attached.get(program) || [];
        const find = (t) => {
          const s = shaders.find((x) => typeOf.get(x) === t);
          const id = s === undefined ? undefined : idOf.get(s);
          return id === undefined ? null : id;
        };
        const record = { vertexId: find("vertex"), fragmentId: find("fragment") };
        // Relinking the same program updates its record instead of duplicating it.
        const at = linked.get(program);
        if (at === undefined) {
          linked.set(program, window.__DITTO_PROGRAMS__.length);
          window.__DITTO_PROGRAMS__.push(record);
        } else {
          window.__DITTO_PROGRAMS__[at] = record;
        }
      } catch {
        // idem
      }
      return origLink.call(this, program);
    };
  };

  patch(window.WebGLRenderingContext && window.WebGLRenderingContext.prototype, 1);
  patch(window.WebGL2RenderingContext && window.WebGL2RenderingContext.prototype, 2);
}

// Shaders compile lazily. Scroll the whole page and wait for the count to SETTLE instead of sleeping for a fixed
// time and hoping.
async function drainCompilation(page, { steps, settleChecks, stepWait }) {
  const count = () => page.evaluate(() => window.__DITTO_SHADERS__?.length ?? 0);
  const total = await page.evaluate(() => Math.max(document.body.scrollHeight - window.innerHeight, 0));

  for (let i = 0; i <= steps; i++) {
    await page.evaluate((y) => window.scrollTo(0, y), Math.round((total / steps) * i));
    await page.waitForTimeout(stepWait);
  }

  let last = await count();
  for (let stable = 0; stable < settleChecks; stable++) {
    await page.waitForTimeout(stepWait);
    const now = await count();
    if (now !== last) { last = now; stable = -1; }
  }
  return last;
}

const USAGE = "Usage: node shader-harvest.mjs --url <url> [--out RECON] [--label original] [--width 1440] [--steps 6] [--headed]";

async function main() {
  const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
  const url = arg("url");
  const out = arg("out", "RECON");
  const label = arg("label", "site");
  const width = parseInt(arg("width", "1440"), 10);
  const steps = parseInt(arg("steps", "6"), 10);
  const headed = process.argv.includes("--headed");
  if (process.argv.includes("--help") || process.argv.includes("-h")) { console.log(USAGE); process.exit(0); }
  if (!url) { console.error(USAGE); process.exit(1); }

  const dir = join(out, "shaders");
  mkdirSync(dir, { recursive: true });

  const chromium = loadPlaywright().chromium;
  const browser = headed
    ? await chromium.launch({ headless: false })
    : await launchChromium(chromium);
  const page = await browser.newPage({ viewport: { width, height: 900 } });

  await page.addInitScript(installProbe);

  // networkidle NEVER settles on a target with analytics (a lesson paid for on a Shopify target).
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(3000); // deixa o chunk pesado (ex: App3D) baixar e montar

  const captured = await drainCompilation(page, { steps, settleChecks: 3, stepWait: 800 });
  const shaders = await page.evaluate(() => window.__DITTO_SHADERS__ || []);
  const programRecords = await page.evaluate(() => window.__DITTO_PROGRAMS__ || []);
  await browser.close();

  const groups = groupShaders(shaders);
  const idToFile = new Map();
  const index = groups.map((g) => {
    const fullHash = sha1(g.representative.source).slice(0, 12);
    const ext = g.type === "vertex" ? "vert" : "frag";
    const file = `${label}-${fullHash}.${ext}`;
    writeFileSync(join(dir, file), g.representative.source);
    for (const id of g.ids) idToFile.set(id, file);
    return {
      file, bodyHash: g.bodyHash, type: g.type, bytes: g.bytes,
      permutations: g.permutations, stock: g.stock,
      samplers: g.samplers, uniforms: g.uniforms, stackHint: g.stackHint,
    };
  });

  const programs = resolvePrograms(programRecords, idToFile);
  const paired = programs.filter((p) => p.vertex && p.fragment).length;

  const fragments = index.filter((g) => g.type === "fragment").length;
  const authored = index.filter((g) => !g.stock).length;
  const pass = index.length >= 2 && fragments >= 1;

  writeFileSync(join(out, `${label}-shaders.json`), JSON.stringify({
    url, label, captured, uniqueBody: index.length, fragments, authored, pass,
    programsLinked: programRecords.length, programsUnique: programs.length, paired,
    programs, shaders: index,
  }, null, 2));

  console.log(
    `shaders[${label}] captured=${captured} uniqueBody=${index.length} ` +
    `fragments=${fragments} authored=${authored} ` +
    `programs=${programs.length} paired=${paired} gate=${pass ? "PASS" : "FAIL"}`,
  );
  if (programs.length && paired === 0) {
    console.warn("WARNING: no program with both a vertex AND a fragment shader; a replay would need an invented vertex shader.");
  }
  if (!pass) console.error("FAIL: the patch came in late, the page did not render, or the target is not WebGL.");
}

// Only runs when called directly, so the test can import the helpers.
if (isMain(import.meta.url)) runMain("shader-harvest", main);
