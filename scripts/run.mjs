#!/usr/bin/env node
// run — the one-shot tour: recon + freeze + animation inventory + report.html with a before/after slider.
//
// Usage: node run.mjs <url> [--clone <url of your rebuild>] [--out ditto-run] [--no-mirror] [--port 0]
// Steps:
//   1. recon-site     screenshots of the original at 1440 and 390, frameworks, counts, console
//   2. mirror-site    freezes every same-origin asset the page really requested into <out>/MIRROR/site
//   3. serve-clone    serves the frozen copy on 127.0.0.1, recon-site captures it the same way
//   4. visual-diff    original vs frozen copy at 1440, one score on the same 1-5 rubric
//   5. anim-inventory what really moves (CSS, WAAPI, JavaScript) on the original
//   6. report.html    one self-contained page: verdicts, the slider, frameworks, animations, next commands
// With --clone, steps 2-3 compare your rebuild instead of a frozen copy: recon-site captures the clone URL and the
// report scores it against the original, with a map of every pixel that differs.
// Exit code: 0 when the report was written (even if the frozen copy scores low), 1 when a step could not run.
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain, runMain } from "./lib/is-main.mjs";
import { renderReport } from "./lib/report-html.mjs";

const SCRIPTS = dirname(fileURLToPath(import.meta.url));

function step(name, args, { allowFail = false } = {}) {
  const started = Date.now();
  process.stdout.write(`▸ ${name.padEnd(15)} `);
  const r = spawnSync(process.execPath, [join(SCRIPTS, `${name}.mjs`), ...args], { encoding: "utf8", timeout: 300000 });
  const ms = Date.now() - started;
  const ok = r.status === 0 || (allowFail && r.status === 2);
  console.log(`${ok ? "done" : `exit ${r.status}`} in ${(ms / 1000).toFixed(1)} s`);
  if (!ok && !allowFail) {
    const tail = `${r.stdout || ""}${r.stderr || ""}`.trim().split("\n").slice(-4).join("\n  ");
    throw new Error(`${name} failed:\n  ${tail}`);
  }
  return { ok, ms, out: `${r.stdout || ""}${r.stderr || ""}` };
}

function freePort() {
  return new Promise((ok, fail) => {
    const srv = createServer();
    srv.once("error", fail);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => ok(port)); });
  });
}

function serve(dir, port) {
  return new Promise((ok, fail) => {
    const child = spawn(process.execPath, [join(SCRIPTS, "serve-clone.mjs"), "--dir", dir, "--port", String(port)], { stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => { child.kill(); fail(new Error("serve-clone did not start in 10 s")); }, 10000);
    child.stdout.on("data", (d) => { if (String(d).includes(String(port))) { clearTimeout(timer); ok(child); } });
    child.on("exit", (code) => { clearTimeout(timer); fail(new Error(`serve-clone exited ${code}`)); });
  });
}

const readJson = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };

// Every file in <out>/RECON that run reads back. A second run into the same --out deletes them first, so a step that
// does not run this time (no mirror, a failed inventory) cannot put the previous run's screenshot or JSON in the report.
// Only these names are touched; anything else in the folder stays.
export function runArtifacts(recon) {
  const files = [join(recon, "visual-diff-1440.json"), join(recon, "anim-inventory.json"), join(recon, "screenshots", "diff-1440.png")];
  for (const label of ["original", "frozen", "clone"]) {
    files.push(join(recon, `${label}-recon.json`));
    for (const w of [1440, 390]) files.push(join(recon, "screenshots", `${label}-${w}.png`));
  }
  return files;
}

const VALUE_FLAGS = ["--clone", "--out", "--port"];

// --key=value and --key value mean the same thing. A value flag with nothing after it, an empty value, or another flag
// in its place is an error, never a silent default.
export function parseRunArgs(raw) {
  const argv = raw.flatMap((a) => {
    const m = /^(--(?:clone|out|port))=(.*)$/.exec(a);
    return m ? [m[1], m[2]] : [a];
  });
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!VALUE_FLAGS.includes(k)) continue;
    if (argv[i + 1] == null || argv[i + 1].trim() === "" || argv[i + 1].startsWith("--")) return { error: `${k} needs a value` };
    i++;
  }
  return { argv };
}

async function main() {
  const usage = "Usage: node run.mjs <http(s) url> [--clone <http(s) url of your rebuild>] [--out ditto-run] [--no-mirror]";
  const parsed = parseRunArgs(process.argv.slice(2));
  if (parsed.error) {
    console.error(`${parsed.error}\n${usage}`);
    process.exit(1);
  }
  const { argv } = parsed;
  const arg = (k, d) => { const i = argv.indexOf(`--${k}`); return i > -1 ? argv[i + 1] : d; };
  const valueAt = new Set(["--clone", "--out", "--port"].map((k) => argv.indexOf(k) + 1).filter((i) => i > 0));
  const url = argv.find((a, i) => !valueAt.has(i) && /^https?:\/\//i.test(a));
  const cloneUrl = arg("clone", null);
  if (!url || (argv.includes("--clone") && !/^https?:\/\//i.test(cloneUrl || ""))) {
    console.error(usage);
    process.exit(1);
  }
  const copy = cloneUrl ? "clone" : "frozen";
  const out = resolve(arg("out", "ditto-run"));
  const recon = join(out, "RECON");
  mkdirSync(recon, { recursive: true });
  for (const f of runArtifacts(recon)) rmSync(f, { force: true });
  const started = Date.now();
  const shown = (p) => { const r = relative(process.cwd(), p); return r && !r.startsWith("..") ? r.replace(/\\/g, "/") : p; };
  console.log(`ditto run ${url}${cloneUrl ? ` --clone ${cloneUrl}` : ""}\n  → ${shown(out)}\n`);

  step("recon-site", ["--url", url, "--out", recon, "--label", "original", "--widths", "1440,390"]);
  const original = readJson(join(recon, "original-recon.json"));

  let frozen = null, diff = null, mirrorOk = false, server = null;
  const shot = (label, w) => join(recon, "screenshots", `${label}-${w}.png`);
  const diffShots = () => {
    if (!existsSync(shot(copy, 1440))) return;
    step("visual-diff", ["--original", shot("original", 1440), "--clone", shot(copy, 1440), "--out", join(recon, "visual-diff-1440.json"), "--diff", join(recon, "screenshots", "diff-1440.png")]);
    diff = readJson(join(recon, "visual-diff-1440.json"));
  };
  if (cloneUrl) {
    step("recon-site", ["--url", cloneUrl, "--out", recon, "--label", "clone", "--widths", "1440,390"]);
    frozen = readJson(join(recon, "clone-recon.json"));
    diffShots();
  } else if (!argv.includes("--no-mirror")) {
    const mirrorDir = join(out, "MIRROR");
    const m = step("mirror-site", ["--url", url, "--out", mirrorDir, "--settle", "800"], { allowFail: true });
    mirrorOk = m.ok && existsSync(join(mirrorDir, "site"));
    if (mirrorOk) {
      const port = parseInt(arg("port", "0"), 10) || await freePort();
      server = await serve(join(mirrorDir, "site"), port);
      try {
        const u = new URL(url);
        const local = `http://127.0.0.1:${port}${u.pathname}${u.search}`;
        step("recon-site", ["--url", local, "--out", recon, "--label", "frozen", "--widths", "1440,390"]);
        frozen = readJson(join(recon, "frozen-recon.json"));
      } finally {
        server.kill();
      }
      diffShots();
    }
  }

  step("anim-inventory", ["--url", url, "--out", join(recon, "anim-inventory.json")], { allowFail: true });
  const inventory = readJson(join(recon, "anim-inventory.json"));

  const rel = (p) => relative(out, p).replace(/\\/g, "/");
  const shots = {};
  for (const [key, label] of [["original", "original"], ["copy", copy]]) for (const w of [1440, 390]) {
    if (existsSync(shot(label, w))) shots[`${key}-${w}`] = rel(shot(label, w));
  }
  if (diff && existsSync(join(recon, "screenshots", "diff-1440.png"))) shots["diff-1440"] = rel(join(recon, "screenshots", "diff-1440.png"));
  const html = renderReport({ url, generatedAt: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000),
    original, frozen, diff, inventory, mirrorOk, shots, cloneUrl });
  const reportPath = join(out, "report.html");
  writeFileSync(reportPath, html);
  console.log(`\n✅ report: ${shown(reportPath)}`);
  if (diff) console.log(`   ${cloneUrl ? "your clone" : "frozen copy"} vs original @1440: ${diff.visualScore}/5 (${(diff.diffPixelRatio * 100).toFixed(2)}% pixels differ)`);
  if (inventory) console.log(`   motion: ${inventory.status}`);
}

if (isMain(import.meta.url)) runMain("run", main);
