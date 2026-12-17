#!/usr/bin/env node
// anim-inventory: enumerate what a site REALLY animates, so a clone never invents motion
// (lesson paid on apple.com: its product tiles are static; only the gallery and hovers move)
// and never deletes motion that exists.
//
// Four probes, because each one is blind to something the others see:
//   1. CDP Animation domain: CSS @keyframes, CSS transitions and WAAPI, straight from the
//      engine, with the real keyframes and per-segment easing.
//   2. Element.animate hook (WAAPI) and transitionrun listener: fallback when CDP is absent.
//   3. Inline style mutations (MutationObserver): motion driven frame by frame from
//      JavaScript, the way GSAP, Motion One or a hand-written rAF loop do it. The engine
//      never registers these as animations, so probes 1 and 2 cannot see them.
//   4. requestAnimationFrame call count: a render loop (canvas/WebGL) moves pixels without
//      touching the DOM at all.
//
// Usage: node anim-inventory.mjs --url <url> [--hover] [--out anim-inventory.json]
import { writeFileSync } from "node:fs";
import { isMain, runMain } from "./lib/is-main.mjs";

// A page that calls rAF this many times during the scan has a running loop, not a
// one-off callback. The scan lasts several seconds, so a real loop is in the hundreds.
export const RAF_LOOP_THRESHOLD = 60;

export function classOf(el) {
  // SVG elements expose className as an SVGAnimatedString, not a string.
  return (el?.getAttribute?.("class") || "").trim();
}

export function buildVerdict({ cdpAvailable, cdpUnique = 0, waapi = 0, transitions = 0, jsMotionElements = 0, rafCalls = 0, canvasCount = 0 }) {
  const rafLoop = rafCalls >= RAF_LOOP_THRESHOLD;
  const parts = [];
  if (cdpUnique) parts.push(`${cdpUnique} engine animation(s) (CSS @keyframes/transitions/WAAPI)`);
  if (waapi && !cdpUnique) parts.push(`${waapi} Element.animate call(s)`);
  if (transitions && !cdpUnique) parts.push(`${transitions} CSS transition type(s)`);
  if (jsMotionElements) parts.push(`${jsMotionElements} element(s) moved by JavaScript inline styles (GSAP/rAF style)`);
  // A rAF loop alone is not motion: smooth-scroll libraries, chat widgets and custom cursors
  // idle in one. It counts only when there is a canvas it could be drawing into.
  if (rafLoop && canvasCount) parts.push(`a requestAnimationFrame render loop (${rafCalls} calls, ${canvasCount} canvas)`);
  const idleLoop = rafLoop && !canvasCount ? ` A requestAnimationFrame loop is running (${rafCalls} calls) but moved nothing measurable; check it by eye.` : "";

  if (parts.length === 0) {
    if (!cdpAvailable) {
      return { status: "UNKNOWN", text: `UNKNOWN: no motion seen, but CDP was unavailable, so stylesheet @keyframes were not checked.${idleLoop}` };
    }
    return { status: "STATIC", text: `STATIC: no CSS, WAAPI or JavaScript motion detected during a full scroll. Do not invent a reveal.${idleLoop}` };
  }
  const notes = [];
  if (jsMotionElements) notes.push("JavaScript-driven motion: verify it with anim-verify --mode js (controlled clock), not by engine timing");
  if (rafLoop && canvasCount) notes.push("canvas motion is invisible to the DOM; use shader-harvest and scene-dump");
  return {
    status: "ANIMATED",
    text: `ANIMATED: ${parts.join(" + ")}. Rebuild only these.${notes.length ? ` Note: ${notes.join("; ")}.` : ""}`,
  };
}

function instrumentPage() {
  window.__ditto = { waapi: [], trans: [], styleTargets: new Map(), raf: 0 };
  const cls = (el) => (el?.getAttribute?.("class") || "").trim().slice(0, 40);
  const tag = (el) => el?.tagName?.toLowerCase() || "";
  const orig = Element.prototype.animate;
  Element.prototype.animate = function (kf, opts) {
    try {
      window.__ditto.waapi.push({ tag: tag(this), cls: cls(this),
        duration: typeof opts === "object" ? opts?.duration : opts, easing: opts?.easing });
    } catch {}
    return orig.call(this, kf, opts);
  };
  addEventListener("transitionrun", (e) => {
    if (window.__ditto.trans.length >= 200) return;
    const cs = getComputedStyle(e.target);
    window.__ditto.trans.push({ tag: tag(e.target), cls: cls(e.target), prop: e.propertyName,
      dur: cs.transitionDuration, easing: cs.transitionTimingFunction });
  }, true);
  const origRaf = window.requestAnimationFrame;
  window.requestAnimationFrame = function (cb) { window.__ditto.raf++; return origRaf.call(this, cb); };
  // Only the motion declarations count: a color or width change is not motion.
  const MOTION_PROP = /^(transform|translate|scale|rotate|opacity)$/i;
  const motionOf = (style) => (style || "").split(";")
    .map((d) => d.split(":").map((x) => x.trim()))
    .filter(([p, v]) => p && v !== undefined && MOTION_PROP.test(p))
    .map(([p, v]) => `${p.toLowerCase()}:${v}`).sort().join(";");
  new MutationObserver((records) => {
    for (const r of records) {
      const el = r.target;
      const now = motionOf(el.getAttribute("style"));
      if (!now || now === motionOf(r.oldValue)) continue;
      const hit = window.__ditto.styleTargets.get(el);
      if (hit) {
        hit.changes++;
        if (hit.values.size < 8) hit.values.add(now);
      } else if (window.__ditto.styleTargets.size < 300) {
        window.__ditto.styleTargets.set(el, { tag: tag(el), cls: cls(el), id: el.id || "", changes: 1, values: new Set([now]), sample: now.slice(0, 120) });
      }
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["style"], attributeOldValue: true });
}

async function describeNodes(cdp, animations, cap) {
  const hints = new Map();
  const ids = [...new Set(animations.map((a) => a.source?.backendNodeId).filter(Boolean))];
  for (const backendNodeId of ids.slice(0, cap)) {
    try {
      const { node } = await cdp.send("DOM.describeNode", { backendNodeId });
      const attrs = node.attributes || [];
      const at = (n) => { const i = attrs.indexOf(n); return i > -1 ? attrs[i + 1] : ""; };
      const c = at("class").trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".");
      hints.set(backendNodeId, node.nodeName.toLowerCase() + (at("id") ? `#${at("id")}` : "") + (c ? `.${c}` : ""));
    } catch {
      // node already removed from the DOM
    }
  }
  return { hints, dropped: Math.max(ids.length - cap, 0) };
}

function dedupCdp(animations, hints) {
  const byType = {};
  const unique = new Map();
  for (const a of animations) {
    const s = a.source || {};
    byType[a.type] = (byType[a.type] || 0) + 1;
    const frames = (s.keyframesRule?.keyframes || []).map((k) => ({ offset: k.offset, easing: k.easing }));
    const key = `${a.type}|${s.keyframesRule?.name || a.name || ""}|${s.duration}|${s.delay}|${s.easing}|${JSON.stringify(frames)}`;
    const hit = unique.get(key);
    if (hit) { hit.instances++; continue; }
    unique.set(key, { type: a.type, name: s.keyframesRule?.name || a.name || "", target: hints.get(s.backendNodeId) || "",
      duration: s.duration, delay: s.delay, iterations: s.iterations, easing: s.easing, keyframes: frames, instances: 1 });
  }
  return { byType, unique: [...unique.values()] };
}

async function main() {
  const { loadPlaywright, launchChromium } = await import("./lib/playwright-loader.mjs");
  const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
  const url = arg("url");
  const doHover = process.argv.includes("--hover");
  const outPath = arg("out", "anim-inventory.json");
  if (!url) { console.error("Usage: node anim-inventory.mjs --url <url> [--hover] [--out anim-inventory.json]"); process.exit(1); }

  const browser = await launchChromium(loadPlaywright().chromium);
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const cdpAnimations = [];
    let cdp = null;
    try {
      cdp = await page.context().newCDPSession(page);
      await cdp.send("DOM.enable");
      await cdp.send("Animation.enable");
      cdp.on("Animation.animationStarted", ({ animation }) => { if (cdpAnimations.length < 400) cdpAnimations.push(animation); });
    } catch {
      cdp = null; // non-Chromium: fall back to the in-page hooks
    }
    await page.addInitScript(instrumentPage);

    // networkidle never settles on pages with analytics; wait explicitly instead.
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(2500);
    const total = await page.evaluate(() => document.body.scrollHeight);
    for (let y = 0; y <= total; y += 500) { await page.evaluate((yy) => window.scrollTo(0, yy), y); await page.waitForTimeout(250); }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    if (doHover) {
      const els = await page.$$("a, button, [role=button]");
      for (const el of els.slice(0, 20)) { try { await el.hover({ timeout: 500 }); await page.waitForTimeout(60); } catch {} }
    }

    const raw = await page.evaluate(() => ({
      waapi: window.__ditto.waapi, trans: window.__ditto.trans, raf: window.__ditto.raf,
      styleTargets: [...window.__ditto.styleTargets.values()].map(({ values, ...t }) => ({ ...t, distinct: values.size })), canvasCount: document.querySelectorAll("canvas").length,
    }));
    const seen = new Set();
    const transitions = raw.trans.filter((t) => { const k = `${t.cls}|${t.prop}|${t.dur}|${t.easing}`; return seen.has(k) ? false : seen.add(k); });
    // 3+ distinct motion values: a two-value toggle (blinking cursor, show/hide) is not motion.
    const jsMotion = raw.styleTargets.filter((t) => t.changes >= 3 && t.distinct >= 3).sort((a, b) => b.changes - a.changes);
    const { hints, dropped } = cdp ? await describeNodes(cdp, cdpAnimations, 80) : { hints: new Map(), dropped: 0 };
    const { byType, unique } = dedupCdp(cdpAnimations, hints);

    const verdict = buildVerdict({ cdpAvailable: !!cdp, cdpUnique: unique.length, waapi: raw.waapi.length,
      transitions: transitions.length, jsMotionElements: jsMotion.length, rafCalls: raw.raf, canvasCount: raw.canvasCount });
    const report = {
      url, status: verdict.status, verdict: verdict.text,
      cdpAvailable: !!cdp, cdpAnimationsSeen: cdpAnimations.length, cdpByType: byType, cdpAnimations: unique.slice(0, 60), nodesDropped: dropped,
      waapiAnimateCalls: raw.waapi.length, waapiSample: raw.waapi.slice(0, 10),
      cssTransitionsUnique: transitions.length, transitions: transitions.slice(0, 40),
      jsMotionElements: jsMotion.length, jsMotion: jsMotion.slice(0, 40),
      rafCalls: raw.raf, canvasCount: raw.canvasCount,
    };
    writeFileSync(outPath, JSON.stringify(report, null, 2));
    console.log(`anim-inventory [${url}]: ${verdict.text}`);
    for (const a of unique.slice(0, 6)) {
      const curve = a.keyframes.find((k) => k.easing && k.easing !== "linear")?.easing || a.easing || "";
      console.log(`  · [${a.type}] ${a.name || "(unnamed)"} on ${a.target || "?"}: ${a.duration}ms delay=${a.delay} ${curve}`);
    }
    for (const t of jsMotion.slice(0, 4)) console.log(`  · [js-style] ${t.tag}${t.id ? `#${t.id}` : ""}${t.cls ? `.${t.cls.split(/\s+/)[0]}` : ""}: ${t.changes} inline-style changes`);
    if (dropped) console.warn(`  WARNING: ${dropped} target node(s) not resolved (cap 80).`);
  } finally {
    await browser.close();
  }
}

if (isMain(import.meta.url)) runMain("anim-inventory", main);
