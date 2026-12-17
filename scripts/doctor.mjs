#!/usr/bin/env node
// doctor — checks that this machine can run Ditto and prints the exact command for whatever is missing.
//
// Usage: node scripts/doctor.mjs [--json] [--no-launch]
//   --json       print the checks as JSON instead of text
//   --no-launch  skip the real browser launch (faster, but a broken Chromium install can slip through)
//
// Required checks decide the exit code (0 = ready, 1 = something to fix). Optional checks only inform.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { playwrightCandidates, launchChromium } from "./lib/playwright-loader.mjs";
import { isMain } from "./lib/is-main.mjs";

const SKILL_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIN_NODE = 20;
const INSTALL_PW = "npm i -D playwright && npx playwright install chromium";

// Finds the Playwright install Ditto would use, and its version, without loading it twice.
export function locatePlaywright({ cwd = process.cwd() } = {}) {
  for (const [label, req, request] of playwrightCandidates({ cwd })) {
    let entry;
    try { entry = req.resolve(request); } catch { continue; }
    let dir = dirname(entry);
    let version = "unknown";
    for (let i = 0; i < 4; i++) {
      const pkg = join(dir, "package.json");
      if (existsSync(pkg)) {
        try {
          const meta = JSON.parse(readFileSync(pkg, "utf8"));
          if (meta.name === "playwright" || meta.name === "playwright-core") { version = meta.version; break; }
        } catch { /* keep walking up */ }
      }
      dir = dirname(dir);
    }
    return { label, entry, version, module: req(request) };
  }
  return null;
}

function check(id, required, ok, detail, fix = "") {
  return { id, required, ok, detail, fix: ok ? "" : fix };
}

export async function diagnose({ cwd = process.cwd(), launch = true, nodeVersion = process.versions.node } = {}) {
  const checks = [];
  const major = parseInt(String(nodeVersion).split(".")[0], 10);
  checks.push(check("node", true, major >= MIN_NODE, `Node ${nodeVersion} (needs ${MIN_NODE}+)`,
    `Install Node ${MIN_NODE} or newer from https://nodejs.org`));

  const pw = locatePlaywright({ cwd });
  checks.push(check("playwright", true, !!pw,
    pw ? `Playwright ${pw.version} from ${pw.label}` : "Playwright not found in the project, the skill folder, the global npm root or the npx cache",
    `Run in the folder you run Ditto from: ${INSTALL_PW}`));

  if (pw) {
    let exe = "";
    try { exe = pw.module.chromium.executablePath(); } catch { /* no browser registry */ }
    const bundled = !!exe && existsSync(exe);
    if (launch) {
      let launched = false, error = "";
      try {
        const browser = await launchChromium(pw.module.chromium);
        launched = true;
        await browser.close();
      } catch (e) {
        error = String(e.message || e).split("\n")[0];
      }
      checks.push(check("chromium", true, launched,
        launched ? `Chromium launched headless${bundled ? "" : " (through the installed Chrome channel)"}` : `Chromium did not launch: ${error}`,
        "npx playwright install chromium"));
    } else {
      checks.push(check("chromium", true, bundled,
        bundled ? `Chromium binary present (${exe})` : "No Chromium binary for this Playwright version",
        "npx playwright install chromium"));
    }
  }

  checks.push(check("skill", true, existsSync(join(SKILL_ROOT, "SKILL.md")),
    `Skill files at ${SKILL_ROOT}`, "Reinstall Ditto: the SKILL.md next to scripts/ is missing"));

  const { locateDembrandt } = await import("./brand-dna.mjs");
  const dembrandt = locateDembrandt({ cwd });
  checks.push(check("dembrandt", false, !!dembrandt,
    dembrandt ? `dembrandt found (${dembrandt}) for brand-dna` : "dembrandt not installed: brand-dna (measured tokens) is off, dna-scaffold still works",
    "npm i -D dembrandt"));

  const plugin = existsSync(join(SKILL_ROOT, ".claude-plugin", "plugin.json"));
  checks.push(check("plugin-manifest", false, plugin,
    plugin ? "Claude Code plugin manifest present" : "No .claude-plugin/plugin.json (fine for a plain skill install)", ""));

  const ready = checks.filter((c) => c.required).every((c) => c.ok);
  return { ready, checks };
}

export function formatReport({ ready, checks }) {
  const lines = ["ditto doctor", ""];
  for (const c of checks) {
    const mark = c.ok ? "ok  " : c.required ? "FAIL" : "info";
    lines.push(`${mark}  ${c.id.padEnd(16)} ${c.detail}`);
    if (c.fix) lines.push(`      ${"".padEnd(16)} fix: ${c.fix}`);
  }
  lines.push("");
  lines.push(ready ? "Ready: every required check passed." : "Not ready: run the fix lines above, then `ditto doctor` again.");
  return lines.join("\n");
}

async function main() {
  const args = process.argv.slice(2);
  const result = await diagnose({ launch: !args.includes("--no-launch") });
  console.log(args.includes("--json") ? JSON.stringify(result, null, 2) : formatReport(result));
  process.exit(result.ready ? 0 : 1);
}

if (isMain(import.meta.url)) main().catch((e) => { console.error(`doctor failed: ${e.message}`); process.exit(1); });
