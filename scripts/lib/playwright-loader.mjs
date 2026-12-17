import { createRequire } from "node:module";
import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

// Portable Playwright resolution. Order:
// 1. The clone project, i.e. the current working directory (`npm i -D playwright` there).
//    The skill usually lives elsewhere (~/.claude/skills/ditto), so resolving only from
//    the script's own folder misses the install the README asks for.
// 2. The skill's own folder (per-project installs under .claude/skills/ditto, or an
//    `npm install` run inside the skill).
// 3. The global npm root (Windows %APPDATA%, then the usual POSIX prefixes).
// 4. Any playwright vendored in the npx cache (where @playwright/mcp keeps it).
function npxCacheCandidates() {
  const base = process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, "npm-cache", "_npx")
    : join(process.env.HOME || process.env.USERPROFILE || ".", ".npm", "_npx");
  if (!existsSync(base)) return [];
  try {
    return readdirSync(base)
      .map((h) => join(base, h, "node_modules", "playwright"))
      .filter((p) => existsSync(p));
  } catch {
    return [];
  }
}

function globalCandidates() {
  if (process.env.APPDATA) return [join(process.env.APPDATA, "npm", "node_modules", "playwright")];
  return [
    "/usr/local/lib/node_modules/playwright",
    "/opt/homebrew/lib/node_modules/playwright",
    "/usr/lib/node_modules/playwright",
    join(homedir(), ".npm-global", "lib", "node_modules", "playwright"),
  ];
}

// Each candidate is [label, require function, request].
export function playwrightCandidates({ cwd = process.cwd() } = {}) {
  const fromProject = createRequire(join(cwd, "__ditto_resolve__.js"));
  const fromSkill = createRequire(import.meta.url);
  return [
    [`project (${cwd})`, fromProject, "playwright"],
    ["skill folder", fromSkill, "playwright"],
    ...[...globalCandidates(), ...npxCacheCandidates()].map((p) => [p, fromSkill, p]),
  ];
}

export function loadPlaywright(options = {}) {
  const tried = [];
  for (const [label, req, request] of playwrightCandidates(options)) {
    try {
      return req(request);
    } catch {
      tried.push(label);
    }
  }
  throw new Error(
    "Playwright not found. Run `npm i -D playwright && npx playwright install chromium` " +
      `in the folder you run Ditto from. Looked in: ${tried.join("; ")}`,
  );
}

export async function launchChromium(chromium) {
  // Point Playwright at the shared ms-playwright cache if nothing else is configured, so a
  // cache-only install still finds a browser binary.
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.LOCALAPPDATA) {
    const ms = join(process.env.LOCALAPPDATA, "ms-playwright");
    if (existsSync(ms)) process.env.PLAYWRIGHT_BROWSERS_PATH = ms;
  }
  try {
    return await chromium.launch({ headless: true });
  } catch (firstError) {
    try {
      return await chromium.launch({ headless: true, channel: "chrome" });
    } catch {
      throw firstError;
    }
  }
}
