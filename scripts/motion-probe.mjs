// motion-probe — captures a site's motion TIMELINE (what a static visual-diff cannot see). Instruments
// IntersectionObserver + scroll listeners, scrolls in steps capturing frames, and samples the sections'
// transform/opacity per scroll position (detects scroll reveals and scroll-linked motion).
//
// Usage:  node motion-probe.mjs --url <url> --out RECON --label original
// Output: <out>/motion/<label>-fNN.png (frames)  +  <out>/<label>-motion.json (signals)
//
// Motion gate (original vs clone):
//   - SIGNAL PARITY: if the original has IO/scroll/transitions and the clone has 0 → FAIL.
//   - PER-FRAME DIFF: run visual-diff on every pair of timeline frames (not on one frame only).
import { loadPlaywright, launchChromium } from "./lib/playwright-loader.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const USAGE = "Usage: node motion-probe.mjs --url <url> [--out RECON] [--label original] [--frames 6] [--width 1440]";
if (process.argv.includes("--help") || process.argv.includes("-h")) { console.log(USAGE); process.exit(0); }

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
const url = arg("url");
const out = arg("out", "RECON");
const label = arg("label", "site");
const frames = parseInt(arg("frames", "6"), 10);   // number of frames in the timeline
const width = parseInt(arg("width", "1440"), 10);
if (!url) { console.error(USAGE); process.exit(1); }

const dir = join(out, "motion");
mkdirSync(dir, { recursive: true });

const chromium = loadPlaywright().chromium;
const browser = await launchChromium(chromium);
const page = await browser.newPage({ viewport: { width, height: 900 } });

// instrument BEFORE loading: count real IO and scroll listeners
await page.addInitScript(() => {
  window.__io = 0; window.__scroll = 0;
  const IO = window.IntersectionObserver;
  // Subclass instead of a plain function, so `instanceof IntersectionObserver` and the
  // prototype keep working inside the page.
  if (IO) window.IntersectionObserver = class extends IO { constructor(...a) { super(...a); window.__io++; } };
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (t, ...r) { if (t === "scroll") window.__scroll++; return add.call(this, t, ...r); };
});

// networkidle never settles on pages with analytics; wait explicitly instead.
await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForTimeout(2500);

const total = await page.evaluate(() => Math.max(document.body.scrollHeight - window.innerHeight, 0));
const step = frames > 1 ? total / (frames - 1) : 0;

// per-section sample: transform + opacity, which reveals IO scroll reveals (opacity 0→1, translateY)
async function sample() {
  return page.evaluate(() => [...document.querySelectorAll("main section, main .section")].slice(0, 12).map((s, i) => {
    const cs = getComputedStyle(s);
    return { i, opacity: cs.opacity, transform: cs.transform, visible: s.getBoundingClientRect().top < window.innerHeight };
  }));
}

const timeline = [];
for (let f = 0; f < frames; f++) {
  const y = Math.round(step * f);
  await page.evaluate((yy) => window.scrollTo(0, yy), y);
  await page.waitForTimeout(650); // let reveals fire
  await page.screenshot({ path: join(dir, `${label}-f${String(f).padStart(2, "0")}.png`), fullPage: false });
  timeline.push({ frame: f, scrollY: y, sections: await sample() });
}

const signals = await page.evaluate(() => {
  let withTransition = 0, withAnimation = 0;
  document.querySelectorAll("*").forEach((el) => {
    const s = getComputedStyle(el);
    if (s.transitionDuration && s.transitionDuration !== "0s") withTransition++;
    if (s.animationName && s.animationName !== "none") withAnimation++;
  });
  return { io: window.__io, scrollListeners: window.__scroll, withTransition, withAnimation };
});

const animated = signals.io > 0 || signals.scrollListeners > 0 || signals.withTransition > 3 || signals.withAnimation > 0;
const report = { url, label, width, frames, totalScroll: total, signals, animated, timeline };
writeFileSync(join(out, `${label}-motion.json`), JSON.stringify(report, null, 2));
console.log(`motion[${label}] animated=${animated} io=${signals.io} scroll=${signals.scrollListeners} transitions=${signals.withTransition} frames=${frames}`);
await browser.close();
