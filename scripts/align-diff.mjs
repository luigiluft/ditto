#!/usr/bin/env node
// align-diff: a visual diff that AUTO-ALIGNS vertically before comparing.
// Lesson paid on the apple.com mirror: a few-px offset (a geo banner present on one side
// only) shifts the whole frame and inflates the diff (a real 1:1 mirror scored 15.6%).
// This sweeps vertical offsets, keeps the one that minimizes the diff, and reports the
// aligned score plus the offset found. Same pixel formula and same 1-5 rubric as
// visual-diff (scripts/lib/score.mjs), so both tools grade a pair identically at offset 0.
//
// Usage: node align-diff.mjs --original a.png --clone b.png [--out align-diff.json] [--range 90] [--threshold 0.08]
import { readFileSync, writeFileSync } from "node:fs";
import { loadPlaywright, launchChromium } from "./lib/playwright-loader.mjs";
import { scoreFromDiff } from "./lib/score.mjs";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
const origPath = arg("original"), clonePath = arg("clone"), outPath = arg("out", "align-diff.json");
const range = parseInt(arg("range", "90"), 10);
const threshold = parseFloat(arg("threshold", "0.08"));
if (!origPath || !clonePath) {
  console.error("Usage: node align-diff.mjs --original a.png --clone b.png [--out align-diff.json] [--range 90] [--threshold 0.08]");
  process.exit(1);
}

const dataUrl = (p) => "data:image/png;base64," + readFileSync(p).toString("base64");

function alignInPage({ oURI, cURI, range, threshold }) {
  const load = (src, name) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`could not decode ${name} image`));
    img.src = src;
  });
  return Promise.all([load(oURI, "original"), load(cURI, "clone")]).then(([o, c]) => {
    const W = Math.min(o.width, c.width), H = Math.min(o.height, c.height);
    const draw = (img) => { const cv = new OffscreenCanvas(W, H); const x = cv.getContext("2d"); x.drawImage(img, 0, 0); return x.getImageData(0, 0, W, H).data; };
    const A = draw(o), B = draw(c);
    // Same per-pixel delta as visual-diff / lib/score.mjs pixelDelta (RGBA mean, /1020).
    function diffAt(dy) {
      let changed = 0, counted = 0, sumAbs = 0;
      const y0 = Math.max(0, dy), y1 = Math.min(H, H + dy);
      for (let y = y0; y < y1; y++) {
        const by = y - dy;
        for (let x = 0; x < W; x++) {
          const ai = (y * W + x) * 4, bi = (by * W + x) * 4;
          const d = (Math.abs(A[ai] - B[bi]) + Math.abs(A[ai + 1] - B[bi + 1]) + Math.abs(A[ai + 2] - B[bi + 2]) + Math.abs(A[ai + 3] - B[bi + 3])) / 1020;
          sumAbs += d; counted++;
          if (d > threshold) changed++;
        }
      }
      return { dy, ratio: counted ? changed / counted : 1, mean: counted ? sumAbs / counted : 1 };
    }
    const raw = diffAt(0);
    let best = raw;
    for (let dy = -range; dy <= range; dy += 4) { const r = diffAt(dy); if (r.ratio < best.ratio) best = r; }
    for (let dy = best.dy - 3; dy <= best.dy + 3; dy++) { const r = diffAt(dy); if (r.ratio < best.ratio) best = r; }
    return { W, H, raw, best };
  });
}

const browser = await launchChromium(loadPlaywright().chromium);
try {
  const page = await browser.newPage();
  const result = await page.evaluate(alignInPage, { oURI: dataUrl(origPath), cURI: dataUrl(clonePath), range, threshold });
  const report = {
    original: origPath, clone: clonePath, dimensions: [result.W, result.H], threshold,
    rawDiffRatio: result.raw.ratio, rawMeanAbsDiff: result.raw.mean, rawScore: scoreFromDiff(result.raw.ratio, result.raw.mean),
    alignedOffsetY: result.best.dy, alignedDiffRatio: result.best.ratio,
    alignedMeanAbsDiff: result.best.mean, alignedScore: scoreFromDiff(result.best.ratio, result.best.mean),
  };
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`align-diff: raw ${(result.raw.ratio * 100).toFixed(1)}% (score ${report.rawScore}) -> aligned ${(result.best.ratio * 100).toFixed(1)}% @ offset ${result.best.dy}px (score ${report.alignedScore}/5)`);
} catch (error) {
  console.error(`align-diff failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
