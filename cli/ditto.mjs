#!/usr/bin/env node
// ditto — one entry point for the Ditto scripts.
//
//   ditto doctor [--json] [--no-launch]   check Node, Playwright and Chromium; print the fix for what is missing
//   ditto run <url> [--out <dir>]          recon + freeze + animation inventory + HTML report with a before/after slider
//   ditto run <url> --clone <url>          the same report, scoring your rebuild against the original
//   ditto <tool> [args]                    run one script, e.g. `ditto recon --url <url> --out RECON`
//   ditto help                             this list
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// Short names for the scripts most people call by hand.
export const ALIASES = {
  doctor: "doctor",
  run: "run",
  recon: "recon-site",
  mirror: "mirror-site",
  serve: "serve-clone",
  dna: "dna-scaffold",
  brand: "brand-dna",
  rebrand: "rebrand-theme",
  diff: "visual-diff",
  align: "align-diff",
  inventory: "anim-inventory",
  verify: "anim-verify",
  motion: "motion-probe",
  audit: "audit-clone",
  compare: "compare-recon",
  routes: "route-crawl",
  interactions: "interaction-probe",
  network: "network-capture",
  assets: "asset-harvest",
  sourcemaps: "sourcemap-hunt",
  shaders: "shader-harvest",
  scene: "scene-dump",
  init: "init-clone",
};

export function resolveTool(name) {
  if (!name || /[\\/]|\.\./.test(name)) return null;
  const script = ALIASES[name] || name.replace(/\.mjs$/, "");
  const file = join(ROOT, "scripts", `${script}.mjs`);
  return existsSync(file) ? file : null;
}

function help() {
  console.log(`ditto — clone a website's look and motion, then rebuild it as your own

Usage:
  ditto doctor [--json] [--no-launch]   check Node, Playwright and Chromium
  ditto run <url> [--out <dir>]          one-shot recon + report.html with a before/after slider
  ditto run <url> --clone <url>          score your rebuild against the original, same report
  ditto <tool> [args]                    run one tool

Tools: ${Object.keys(ALIASES).filter((k) => k !== "doctor" && k !== "run").join(", ")}
Each tool prints its own usage with --help. The full workflow is in SKILL.md.`);
}

const [cmd, ...rest] = process.argv.slice(2);
if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
  help();
  process.exit(cmd ? 0 : 1);
}
const file = resolveTool(cmd);
if (!file) {
  console.error(`Unknown command: ${cmd}. Run \`ditto help\` for the list.`);
  process.exit(1);
}
const r = spawnSync(process.execPath, [file, ...rest], { stdio: "inherit" });
process.exit(r.status ?? 1);
