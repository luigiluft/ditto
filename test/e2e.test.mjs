// Browser tests against local fixtures only (no public site). Run with `npm run test:e2e`.
// Needs Playwright + Chromium: `npm i && npx playwright install chromium`.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, mkdirSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright, launchChromium } from "../scripts/lib/playwright-loader.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIX = join(ROOT, "test", "fixtures");
const DEMO = join(ROOT, "examples", "anim-demo");
const url = (file) => pathToFileURL(file).href;
const tmp = mkdtempSync(join(tmpdir(), "ditto-e2e-"));

function run(script, args) {
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", script), ...args], { cwd: ROOT, encoding: "utf8", timeout: 120000 });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}
const json = (p) => JSON.parse(readFileSync(p, "utf8"));

test("anim-inventory sees CSS @keyframes with no JavaScript", () => {
  const out = join(tmp, "inv-kf.json");
  const r = run("anim-inventory.mjs", ["--url", url(join(FIX, "keyframes.html")), "--out", out]);
  assert.equal(r.code, 0, r.out);
  const rep = json(out);
  assert.equal(rep.status, "ANIMATED");
  assert.equal(rep.cdpAnimations[0].name, "driftUp");
  assert.equal(rep.cdpAnimations[0].duration, 1200);
});

test("anim-inventory sees requestAnimationFrame / GSAP-style motion", () => {
  const out = join(tmp, "inv-raf.json");
  const r = run("anim-inventory.mjs", ["--url", url(join(FIX, "raf.html")), "--out", out]);
  assert.equal(r.code, 0, r.out);
  const rep = json(out);
  assert.equal(rep.status, "ANIMATED");
  assert.ok(rep.jsMotionElements >= 1, JSON.stringify(rep.jsMotion));
});

test("anim-inventory still says STATIC for a static page", () => {
  const out = join(tmp, "inv-static.json");
  run("anim-inventory.mjs", ["--url", url(join(FIX, "static-a.html")), "--out", out]);
  assert.equal(json(out).status, "STATIC");
});

test("anim-inventory: blinking caret and idle rAF loop stay STATIC", () => {
  const out = join(tmp, "inv-idle.json");
  run("anim-inventory.mjs", ["--url", url(join(FIX, "idle.html")), "--out", out]);
  const rep = json(out);
  assert.equal(rep.status, "STATIC", rep.verdict);
  assert.ok(rep.rafCalls > 60, `rafCalls=${rep.rafCalls}`);
});

test("anim-verify: README proof still holds (good MATCH, bad DIVERGE)", () => {
  const args = (c) => ["--original", url(join(DEMO, "original.html")), "--clone", url(join(DEMO, c)), "--selector", ".card", "--trigger-class", "play", "--out", join(tmp, `${c}.json`)];
  assert.equal(run("anim-verify.mjs", args("clone-good.html")).code, 0);
  const bad = run("anim-verify.mjs", args("clone-bad.html"));
  assert.equal(bad.code, 2, bad.out);
  assert.equal(json(join(tmp, "clone-bad.html.json")).status, "DIVERGE");
});

test("anim-verify: rAF motion vs a static page is caught in js mode, never MATCH", () => {
  const out = join(tmp, "av-raf.json");
  const r = run("anim-verify.mjs", ["--original", url(join(FIX, "raf.html")), "--clone", url(join(FIX, "static-a.html")), "--selector", ".card", "--out", out]);
  assert.equal(r.code, 2, r.out);
  const rep = json(out);
  assert.equal(rep.mode, "js");
  assert.equal(rep.status, "DIVERGE");
  assert.match(rep.reason, /the clone does not/);
});

test("anim-verify js mode: GSAP clone with the right ease MATCH, wrong ease DIVERGE", () => {
  const args = (c) => ["--original", url(join(FIX, "gsap-original.html")), "--clone", url(join(FIX, c)), "--selector", ".card",
    "--trigger-click", "#play", "--duration", "1000", "--steps", "20", "--out", join(tmp, `${c}.json`)];
  const good = run("anim-verify.mjs", args("gsap-clone-good.html"));
  assert.equal(good.code, 0, good.out);
  assert.equal(json(join(tmp, "gsap-clone-good.html.json")).mode, "js");
  const bad = run("anim-verify.mjs", args("gsap-clone-bad.html"));
  assert.equal(bad.code, 2, bad.out);
  const rep = json(join(tmp, "gsap-clone-bad.html.json"));
  assert.equal(rep.status, "DIVERGE");
  assert.ok(rep.curveError.max > 0.15, JSON.stringify(rep.curveError));
});

test("visual-diff and align-diff give the same score for the same pair", async () => {
  const browser = await launchChromium(loadPlaywright().chromium);
  const shots = [];
  try {
    for (const f of ["static-a.html", "static-b.html"]) {
      const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
      await page.goto(url(join(FIX, f)));
      const p = join(tmp, `${f}.png`);
      await page.screenshot({ path: p });
      shots.push(p);
      await page.close();
    }
  } finally {
    await browser.close();
  }
  const vd = join(tmp, "vd.json"), ad = join(tmp, "ad.json");
  assert.equal(run("visual-diff.mjs", ["--original", shots[0], "--clone", shots[1], "--out", vd]).code, 0);
  assert.equal(run("align-diff.mjs", ["--original", shots[0], "--clone", shots[1], "--out", ad, "--range", "8"]).code, 0);
  assert.equal(json(ad).rawScore, json(vd).visualScore);
  assert.ok(Math.abs(json(ad).rawDiffRatio - json(vd).diffPixelRatio) < 1e-9);
});

test("align-diff fails fast on an unreadable image instead of hanging", () => {
  const r = run("align-diff.mjs", ["--original", join(FIX, "static-a.html"), "--clone", join(FIX, "static-b.html"), "--out", join(tmp, "bad.json")]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /could not decode/);
});

let server;
const PORT = 8700 + Math.floor(Math.random() * 200);
before(async () => {
  server = spawn(process.execPath, [join(ROOT, "scripts", "serve-clone.mjs"), "--dir", FIX, "--port", String(PORT)], { stdio: "pipe" });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("serve-clone did not start")), 10000);
    server.stdout.on("data", (d) => { if (String(d).includes(String(PORT))) { clearTimeout(t); resolve(); } });
  });
});
after(() => server?.kill());

test("serve-clone serves HTTP/1.1 with keep-alive", async () => {
  const res = await fetch(`http://127.0.0.1:${PORT}/static-a.html`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /text\/html/);
  assert.match(await res.text(), /STATIC A/);
});

test("serve-clone refuses paths outside its root", async () => {
  for (const p of ["/..%2f..%2fpackage.json", "/../../package.json", "/%2e%2e/%2e%2e/package.json"]) {
    const res = await fetch(`http://127.0.0.1:${PORT}${p}`);
    const body = await res.text();
    assert.notEqual(res.status, 200, `${p} -> ${res.status}`);
    assert.doesNotMatch(body, /"name": "ditto"/, p);
  }
});

test("mirror-site copies a served page to disk", () => {
  const out = join(tmp, "mirror");
  const r = run("mirror-site.mjs", ["--url", `http://127.0.0.1:${PORT}/static-a.html`, "--out", out, "--settle", "300"]);
  assert.equal(r.code, 0, r.out);
  assert.ok(existsSync(join(out, "site", "static-a.html")), r.out);
  assert.match(readFileSync(join(out, "site", "static-a.html"), "utf8"), /STATIC A/);
});

test("brand-dna: drives dembrandt over CDP with a clean environment and collects only this run's files", () => {
  const out = join(tmp, "brand");
  mkdirSync(join(out, "output", "old-site"), { recursive: true });
  const stale = join(out, "output", "old-site", "theme.css");
  writeFileSync(stale, "/* stale */");
  utimesSync(stale, new Date(Date.now() - 3600e3), new Date(Date.now() - 3600e3));
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "brand-dna.mjs"), "--url", `http://127.0.0.1:${PORT}/brand.html`, "--out", out,
    "--dembrandt", join(FIX, "fake-dembrandt.mjs")], { cwd: ROOT, encoding: "utf8", timeout: 120000,
    env: { ...process.env, DEMBRANDT_KEY: "dk_test_value", SOME_API_TOKEN: "tok_test_value" } });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const seen = json(join(out, "env-seen.json"));
  assert.ok(seen.cdp, "the CDP endpoint answered");
  assert.ok(!seen.keys.includes("DEMBRANDT_KEY") && !seen.keys.includes("SOME_API_TOKEN"), "no secrets reach the third-party CLI");
  assert.ok(seen.args.includes("--no-headed-fallback") && !seen.args.includes("--stealth") && !seen.args.includes("--key"));
  assert.match(readFileSync(join(out, "theme.css"), "utf8"), /#ff7a1a/, "this run's theme, not the stale one");
  assert.equal(json(join(out, "design-dna.json")).design_system.color.accent.hex, "#ff7a1a");
});

test("ditto run --clone: scores the demo rebuild against the original and maps what differs", async () => {
  const demoPort = PORT + 300;
  const demo = spawn(process.execPath, [join(ROOT, "scripts", "serve-clone.mjs"), "--dir", join(ROOT, "examples", "run-demo"), "--port", String(demoPort)], { stdio: "pipe" });
  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("serve-clone did not start")), 10000);
      demo.stdout.on("data", (d) => { if (String(d).includes(String(demoPort))) { clearTimeout(t); resolve(); } });
    });
    const out = join(tmp, "run-clone");
    const base = `http://127.0.0.1:${demoPort}`;
    const cli = (args) => spawnSync(process.execPath, [join(ROOT, "cli", "ditto.mjs"), "run", ...args], { cwd: ROOT, encoding: "utf8", timeout: 300000 });
    assert.equal(cli([`${base}/original.html`, "--clone", "not-a-url"]).status, 1, "a clone that is not http(s) is refused");
    assert.equal(cli([`${base}/original.html`, "--clone=not-a-url"]).status, 1, "--clone=<url> is read, not ignored");
    // --clone first: its value must not be taken for the original.
    const r = cli(["--clone", `${base}/clone.html`, `${base}/original.html`, "--out", out]);
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.equal(json(join(out, "RECON", "original-recon.json")).url, `${base}/original.html`);
    assert.equal(json(join(out, "RECON", "clone-recon.json")).url, `${base}/clone.html`);
    assert.ok(!existsSync(join(out, "MIRROR")), "no freeze when a clone is given");
    const diff = json(join(out, "RECON", "visual-diff-1440.json"));
    assert.ok(diff.visualScore < 5 && diff.diffPixelRatio > 0.01, `three deliberate mistakes should show, got ${diff.visualScore} / ${diff.diffPixelRatio}`);
    const html = readFileSync(join(out, "report.html"), "utf8");
    assert.match(html, /src="RECON\/screenshots\/clone-1440\.png"/);
    assert.match(html, /Where they differ[\s\S]*src="RECON\/screenshots\/diff-1440\.png"/);
    assert.match(r.stdout, /your clone vs original @1440/);
  } finally {
    demo.kill();
  }
});

test("ditto run: recon + freeze + inventory + report.html with the slider", () => {
  const out = join(tmp, "run");
  const r = spawnSync(process.execPath, [join(ROOT, "cli", "ditto.mjs"), "run", `http://127.0.0.1:${PORT}/brand.html`, "--out", out],
    { cwd: ROOT, encoding: "utf8", timeout: 300000 });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  for (const f of ["report.html", "RECON/original-recon.json", "RECON/frozen-recon.json", "RECON/visual-diff-1440.json",
    "RECON/anim-inventory.json", "RECON/screenshots/original-1440.png", "RECON/screenshots/frozen-1440.png", "MIRROR/site/brand.html"]) {
    assert.ok(existsSync(join(out, f)), `missing ${f}`);
  }
  const diff = json(join(out, "RECON", "visual-diff-1440.json"));
  assert.ok(diff.visualScore >= 4.5, `a frozen copy of a self-contained page should be pixel-close, got ${diff.visualScore}`);
  const html = readFileSync(join(out, "report.html"), "utf8");
  assert.match(html, /class="cmp" id="c1440"/);
  assert.match(html, /src="RECON\/screenshots\/frozen-1440\.png"/);
  assert.match(html, /Northwind Labs/);
});
