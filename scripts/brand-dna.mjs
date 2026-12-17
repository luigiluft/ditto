#!/usr/bin/env node
// brand-dna — measured design tokens for the DNA and rebrand stages, through dembrandt (MIT, npm).
//
// dna-scaffold only pre-fills what recon saw and leaves the rest empty. dembrandt measures the rendered page:
// colours with their usage, type scale, spacing, radii, shadows, motion, plus W3C DTCG tokens, a Tailwind v4 @theme
// and a DESIGN.md. This script runs it against a Chromium launched by Ditto's own Playwright (over CDP), so no
// second browser download is needed, and writes everything into one folder.
//
// Usage: node brand-dna.mjs --url <url> --out <dir> [--recon RECON/original-recon.json] [--dembrandt <path to dist/index.js>]
// Output: <dir>/dembrandt.json (raw), <dir>/tokens.dtcg.json, <dir>/theme.css, <dir>/DESIGN.md (when dembrandt writes
//         them), <dir>/design-dna.json (skeleton pre-filled from recon + dembrandt measurements)
//
// dembrandt is optional: install it where you run Ditto (`npm i -D dembrandt`). Never runs headed, never uses its
// stealth mode, never syncs to a dembrandt account (no --key is passed and DEMBRANDT_KEY is cleared).
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, copyFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain, runMain } from "./lib/is-main.mjs";
import { dnaFromDembrandt } from "./lib/dembrandt-map.mjs";

const SKILL_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export function locateDembrandt({ cwd = process.cwd(), explicit = "" } = {}) {
  if (explicit) return existsSync(explicit) ? resolve(explicit) : null;
  // dembrandt's package exports do not expose package.json, so walk node_modules folders up from each base.
  for (const base of [cwd, SKILL_ROOT]) {
    let dir = resolve(base);
    for (;;) {
      const cli = join(dir, "node_modules", "dembrandt", "dist", "index.js");
      if (existsSync(cli)) return cli;
      const up = dirname(dir);
      if (up === dir) break;
      dir = up;
    }
  }
  return null;
}

function freePort() {
  return new Promise((ok, fail) => {
    const srv = createServer();
    srv.once("error", fail);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => ok(port)); });
  });
}

function runNode(cli, args, { cwd, env, timeoutMs }) {
  return new Promise((ok) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on("close", (code) => { clearTimeout(timer); ok({ code, stdout, stderr }); });
  });
}

// The third-party CLI gets only what it needs to run Node and find a browser: no API keys or tokens from the caller's
// environment (DEMBRANDT_KEY included, so it never syncs to an account).
const ENV_ALLOW = new Set(["PATH", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH",
  "TEMP", "TMP", "TMPDIR", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PLAYWRIGHT_BROWSERS_PATH", "LANG", "LC_ALL", "XDG_CACHE_HOME"]);
export function dembrandtEnv(source, port) {
  const env = {};
  for (const [k, v] of Object.entries(source)) if (ENV_ALLOW.has(k.toUpperCase())) env[k] = v;
  env.BROWSER_CDP_ENDPOINT = `http://127.0.0.1:${port}`;
  env.DEMBRANDT_NO_HEADED_FALLBACK = "1";
  return env;
}

// dembrandt writes its files under output/<domain>/ in its working folder; bring them to the top of --out.
// Only files written by this run count (mtime >= since), so a reused --out never promotes an older site's theme.
export function collectOutputs(outDir, since = 0) {
  const base = join(outDir, "output");
  if (!existsSync(base)) return [];
  const moved = [];
  const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  for (const file of walk(base)) {
    if (statSync(file).mtimeMs < since) continue;
    const name = file.split(/[\\/]/).pop();
    let target = null;
    if (/\.tokens\.json$|dtcg/i.test(name)) target = "tokens.dtcg.json";
    else if (/^theme\.css$/i.test(name)) target = "theme.css";
    else if (/^shadcn\.css$/i.test(name)) target = "shadcn.css";
    else if (/^DESIGN\.md$/i.test(name)) target = "DESIGN.md";
    if (target) { copyFileSync(file, join(outDir, target)); moved.push(target); }
  }
  return [...new Set(moved)];
}

async function main() {
  const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
  const url = arg("url"), out = arg("out");
  if (!url || !out) {
    console.error("Usage: node brand-dna.mjs --url <url> --out <dir> [--recon RECON/original-recon.json] [--dembrandt <dist/index.js>]");
    process.exit(1);
  }
  const cli = locateDembrandt({ explicit: arg("dembrandt", "") });
  if (!cli) {
    console.error("dembrandt not found. Install it where you run Ditto: npm i -D dembrandt (MIT). Or pass --dembrandt <path to dist/index.js>.");
    process.exit(1);
  }
  const outDir = resolve(out);
  mkdirSync(outDir, { recursive: true });
  const startedAt = Date.now() - 2000; // filesystem mtime resolution margin

  const { loadPlaywright, launchChromium } = await import("./lib/playwright-loader.mjs");
  const port = await freePort();
  const chromium = loadPlaywright().chromium;
  const browser = await launchChromium({ launch: (o) => chromium.launch({ ...o, args: [`--remote-debugging-port=${port}`] }) });
  let result;
  try {
    result = await runNode(cli, [url, "--json-only", "--dtcg", "--tailwind", "--design-md", "--no-headed-fallback"],
      { cwd: outDir, env: dembrandtEnv(process.env, port), timeoutMs: 180000 });
  } finally {
    await browser.close();
  }
  if (result.code !== 0) {
    console.error(`dembrandt exited ${result.code}: ${result.stderr.split("\n").slice(-5).join(" ").trim()}`);
    process.exit(1);
  }
  let raw;
  try {
    raw = JSON.parse(result.stdout.slice(result.stdout.indexOf("{")));
  } catch {
    console.error("dembrandt did not print JSON; first bytes: " + result.stdout.slice(0, 200));
    process.exit(1);
  }
  writeFileSync(join(outDir, "dembrandt.json"), JSON.stringify(raw, null, 2));
  const files = collectOutputs(outDir, startedAt);

  let recon = null;
  const reconPath = arg("recon", "");
  if (reconPath) { try { recon = JSON.parse(readFileSync(reconPath, "utf8")); } catch (e) { console.warn(`could not read recon (${e.message}); using dembrandt only`); } }
  const dna = dnaFromDembrandt(raw, { url, recon });
  writeFileSync(join(outDir, "design-dna.json"), JSON.stringify(dna, null, 2) + "\n");

  const c = dna.design_system.color;
  console.log(`brand-dna: ${url}`);
  console.log(`  colours: primary ${c.primary.hex || "-"} · accent ${c.accent.hex || "-"} · background ${c.surface.background || "-"} (${dna._dembrandt_signals.palette.length} measured)`);
  console.log(`  type: heading ${dna.design_system.typography.font_families.heading || "-"} · body ${dna.design_system.typography.font_families.body || "-"}`);
  console.log(`  files: dembrandt.json, design-dna.json${files.length ? ", " + files.join(", ") : ""} → ${outDir}`);
}

if (isMain(import.meta.url)) runMain("brand-dna", main);
