#!/usr/bin/env node
// anim-verify: check that an ANIMATION is 1:1, not just its end frame.
// Seeks every engine-registered animation of an element deterministically through the Web
// Animations API (getAnimations() -> pause -> currentTime = t), samples the motion curve
// (translateX/Y, scale, opacity) on both sides, and compares the curve plus the real
// timing (duration, easing, delay). Catches a wrong easing that an endpoint diff misses.
//
// Scope: CSS transitions, CSS @keyframes and Element.animate. Motion driven frame by
// frame from JavaScript (GSAP, rAF loops) is NOT registered with the engine, so this tool
// cannot see it. When neither side has an engine animation the verdict is UNVERIFIED,
// never MATCH. Run anim-inventory first to know which kind of motion the target uses.
//
// Usage: node anim-verify.mjs --original <url> --clone <url> --selector "<css>" \
//          [--trigger-class play] [--trigger-selector body] [--duration 1200] [--steps 24] [--out r.json]
// Exit code: 0 MATCH, 2 DIVERGE or UNVERIFIED, 1 usage or runtime error.
import { writeFileSync } from "node:fs";
import { isMain, runMain } from "./lib/is-main.mjs";

const CHANNELS = ["ty", "tx", "sx", "opacity"];
const STILL = 1e-6;

// Mean error per channel, normalized by the ORIGINAL's amplitude. A channel that does not
// move on either side contributes 0; a channel that moves on only one side contributes 1.
export function curveError(a, b) {
  const out = {};
  const n = Math.min(a.length, b.length);
  for (const ch of CHANNELS) {
    const va = a.map((s) => s[ch] ?? 0);
    const vb = b.map((s) => s[ch] ?? 0);
    const rangeA = Math.max(...va) - Math.min(...va);
    const rangeB = Math.max(...vb) - Math.min(...vb);
    if (rangeA < STILL) {
      out[ch] = rangeB < STILL ? 0 : 1;
      continue;
    }
    let err = 0;
    for (let i = 0; i < n; i++) err += Math.abs(va[i] - vb[i]) / rangeA;
    out[ch] = n ? Math.min(err / n, 1) : 1;
  }
  out.max = Math.max(...CHANNELS.map((ch) => out[ch]));
  return out;
}

export function curveScoreFrom(maxErr) {
  return maxErr <= 0.03 ? 5 : maxErr <= 0.07 ? 4 : maxErr <= 0.15 ? 3 : maxErr <= 0.3 ? 2 : 1;
}

export function judge(original, clone) {
  const countO = original.animCount || 0;
  const countC = clone.animCount || 0;
  if (countO === 0 && countC === 0) {
    return { status: "UNVERIFIED", pass: false,
      reason: "No engine-registered animation on either side. If the element moves, it is driven by JavaScript (GSAP/rAF) and this tool cannot measure it; compare motion-probe frames instead." };
  }
  if (countO === 0) return { status: "DIVERGE", pass: false, reason: "The clone animates an element that is static on the original (invented motion)." };
  if (countC === 0) return { status: "DIVERGE", pass: false, reason: "The original animates this element; the clone does not." };

  // An animation of color, width, rotate, filter or clip-path leaves all measured channels
  // flat on both sides; a 0% error there means "not measured", not "identical".
  const moves = (samples) => CHANNELS.some((ch) => {
    const v = samples.map((s) => s[ch] ?? 0);
    return Math.max(...v) - Math.min(...v) >= STILL;
  });
  if (!moves(original.samples) && !moves(clone.samples)) {
    const props = [...new Set([...(original.spec || []), ...(clone.spec || [])].flatMap((s) => s.props || []))];
    return { status: "UNVERIFIED", pass: false,
      reason: `The animation exists but moves none of the measured channels (translate, scale, opacity)${props.length ? `; it animates: ${props.join(", ")}` : ""}. Compare it by frames instead.` };
  }

  const err = curveError(original.samples, clone.samples);
  const curveScore = curveScoreFrom(err.max);
  const specO = original.spec[0] || {};
  const specC = clone.spec[0] || {};
  const timing = { duration: specO.duration === specC.duration, easing: specO.easing === specC.easing, delay: specO.delay === specC.delay };
  const pass = curveScore >= 4 && timing.duration && timing.easing;
  return { status: pass ? "MATCH" : "DIVERGE", pass, curveError: err, curveScore, timing,
    reason: pass ? "Curve and timing match." : "Motion curve or timing differs." };
}

function sampleInPage({ sel, ts, tc, duration, steps }) {
  const el = document.querySelector(sel);
  if (!el) return { err: `selector matched nothing: ${sel}` };
  if (tc) { document.querySelector(ts)?.classList.add(tc); void el.offsetHeight; }
  const anims = el.getAnimations();
  anims.forEach((a) => a.pause());
  const spec = anims.map((a) => {
    const t = a.effect?.getTiming?.() || {};
    const props = new Set((a.effect?.getKeyframes?.() || []).flatMap((k) => Object.keys(k).filter((p) => !["offset", "composite", "easing", "computedOffset"].includes(p))));
    return { duration: t.duration, delay: t.delay, easing: t.easing, fill: t.fill, props: [...props] };
  });
  const read = () => {
    const cs = getComputedStyle(el);
    const m = new DOMMatrixReadOnly(cs.transform === "none" ? "" : cs.transform);
    return { tx: m.m41, ty: m.m42, sx: m.a, sy: m.d, opacity: parseFloat(cs.opacity) };
  };
  const samples = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i * duration) / steps;
    anims.forEach((a) => { try { a.currentTime = t; } catch {} });
    samples.push({ t: Math.round(t), ...read() });
  }
  return { spec, samples, animCount: anims.length };
}

async function main() {
  const { loadPlaywright, launchChromium } = await import("./lib/playwright-loader.mjs");
  const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
  const origURL = arg("original"), cloneURL = arg("clone"), selector = arg("selector");
  const triggerClass = arg("trigger-class", ""), triggerSel = arg("trigger-selector", "body");
  const duration = parseInt(arg("duration", "1200"), 10), steps = parseInt(arg("steps", "24"), 10);
  const outPath = arg("out", "anim-verify.json");
  if (!origURL || !cloneURL || !selector) {
    console.error("Usage: node anim-verify.mjs --original <url> --clone <url> --selector \"<css>\" [--trigger-class cls] [--out r.json]");
    process.exit(1);
  }

  const browser = await launchChromium(loadPlaywright().chromium);
  let O, C;
  try {
    const sample = async (url) => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
      const r = await page.evaluate(sampleInPage, { sel: selector, ts: triggerSel, tc: triggerClass, duration, steps });
      await page.close();
      if (r.err) throw new Error(`${url}: ${r.err}`);
      return r;
    };
    O = await sample(origURL);
    C = await sample(cloneURL);
  } finally {
    await browser.close();
  }

  const verdict = judge(O, C);
  const report = {
    selector, duration, steps, ...verdict,
    animCount: { original: O.animCount, clone: C.animCount },
    spec: { original: O.spec, clone: C.spec },
    curves: { t: O.samples.map((s) => s.t), original_ty: O.samples.map((s) => s.ty), clone_ty: C.samples.map((s) => s.ty),
      original_opacity: O.samples.map((s) => s.opacity), clone_opacity: C.samples.map((s) => s.opacity) },
  };
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  const pct = verdict.curveError ? `${(verdict.curveError.max * 100).toFixed(1)}%` : "n/a";
  const tick = (b) => (b ? "ok" : "x");
  const timing = verdict.timing ? ` | timing dur=${tick(verdict.timing.duration)} easing=${tick(verdict.timing.easing)}` : "";
  console.log(`anim-verify [${selector}]: ${verdict.status} | curve-err ${pct}${timing}`);
  console.log(`  ${verdict.reason}`);
  if (O.spec[0] || C.spec[0]) console.log(`  easing original: ${O.spec[0]?.easing || "-"} | clone: ${C.spec[0]?.easing || "-"}`);
  process.exitCode = verdict.pass ? 0 : 2;
}

if (isMain(import.meta.url)) runMain("anim-verify", main);
