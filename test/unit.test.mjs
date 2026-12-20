// Offline unit tests: no browser, no network. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { loadPlaywright, playwrightCandidates } from "../scripts/lib/playwright-loader.mjs";
import { scoreFromDiff, pixelDelta } from "../scripts/lib/score.mjs";
import { judge, judgeJs, curveError } from "../scripts/anim-verify.mjs";
import { buildVerdict, RAF_LOOP_THRESHOLD } from "../scripts/anim-inventory.mjs";
import { decodePath, urlToLocalPath, cdnLocalPath, safeDest, isPrivateHost } from "../scripts/lib/mirror-paths.mjs";
import { isMain } from "../scripts/lib/is-main.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("loader resolves playwright from the clone project (cwd) before anything else", () => {
  const project = mkdtempSync(join(tmpdir(), "ditto-proj-"));
  const pkg = join(project, "node_modules", "playwright");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "playwright", version: "0.0.0-stub", main: "index.js" }));
  writeFileSync(join(pkg, "index.js"), "module.exports = { stub: 'from-project' };");
  assert.equal(playwrightCandidates({ cwd: project })[0][0].startsWith("project"), true);
  assert.deepEqual(loadPlaywright({ cwd: project }), { stub: "from-project" });
});

const still = (n, v = {}) => Array.from({ length: n }, (_, i) => ({ t: i, ty: 0, tx: 0, sx: 1, opacity: 1, ...v }));
const moving = (n) => Array.from({ length: n }, (_, i) => ({ t: i, ty: 60 - (60 * i) / (n - 1), tx: 0, sx: 1, opacity: i / (n - 1) }));

test("anim-verify never says MATCH when neither side has an engine animation", () => {
  const v = judge({ animCount: 0, spec: [], samples: still(5) }, { animCount: 0, spec: [], samples: still(5) });
  assert.equal(v.status, "UNVERIFIED");
  assert.equal(v.pass, false);
});

test("anim-verify js mode: same curve MATCH, other ease DIVERGE, nothing moving UNVERIFIED", () => {
  const ease = (f) => Array.from({ length: 21 }, (_, i) => ({ t: i * 50, ty: 160 * (1 - f(i / 20)), tx: 0, sx: 1, opacity: f(i / 20) }));
  const power3Out = (p) => 1 - (1 - p) ** 3;
  const linear = (p) => p;
  assert.equal(judgeJs({ samples: ease(power3Out) }, { samples: ease(power3Out) }).status, "MATCH");
  const wrong = judgeJs({ samples: ease(power3Out) }, { samples: ease(linear) });
  assert.equal(wrong.status, "DIVERGE");
  assert.equal(wrong.pass, false);
  assert.equal(judgeJs({ samples: still(5) }, { samples: still(5) }).status, "UNVERIFIED");
  assert.equal(judgeJs({ samples: ease(linear) }, { samples: still(21) }).status, "DIVERGE");
});

test("anim-verify flags a clone that drops or invents motion", () => {
  const anim = { animCount: 1, spec: [{ duration: 800, easing: "ease", delay: 0 }], samples: moving(5) };
  const none = { animCount: 0, spec: [], samples: still(5) };
  assert.equal(judge(anim, none).status, "DIVERGE");
  assert.equal(judge(none, anim).status, "DIVERGE");
});

test("anim-verify matches identical curves and timing", () => {
  const a = { animCount: 1, spec: [{ duration: 800, easing: "ease", delay: 0 }], samples: moving(9) };
  const v = judge(a, structuredClone(a));
  assert.equal(v.status, "MATCH");
  assert.equal(v.curveError.max, 0);
});

test("curveError stays in [0, 1] when the original channel does not move", () => {
  const err = curveError(still(5), still(5, { ty: 300 }).map((s, i) => ({ ...s, ty: i * 75 })));
  assert.equal(err.ty, 1);
  assert.ok(err.max <= 1);
  assert.equal(curveError(still(5), still(5, { ty: 300 })).ty, 0); // both still, different place
});

test("one scoring rubric: pixelDelta and score boundaries", () => {
  assert.equal(pixelDelta(255, 255, 255, 255), 1);
  assert.equal(pixelDelta(0, 0, 0, 0), 0);
  assert.equal(scoreFromDiff(0, 0), 5);
  assert.equal(scoreFromDiff(0.04, 0.02), 4.5);
  assert.equal(scoreFromDiff(0.057, 0.03), 4);
  assert.equal(scoreFromDiff(0.5, 0.5), 1);
});

test("visual-diff and align-diff import the shared rubric instead of their own", () => {
  for (const f of ["visual-diff.mjs", "align-diff.mjs"]) {
    const src = readFileSync(join(ROOT, "scripts", f), "utf8");
    assert.match(src, /from "\.\/lib\/score\.mjs"/, f);
    assert.doesNotMatch(src, /function scoreFromDiff|const score = \(r\)/, f);
  }
});

test("anim-inventory verdict: STATIC only when every probe is silent and CDP ran", () => {
  assert.equal(buildVerdict({ cdpAvailable: true }).status, "STATIC");
  assert.equal(buildVerdict({ cdpAvailable: false }).status, "UNKNOWN");
  assert.equal(buildVerdict({ cdpAvailable: true, cdpUnique: 1 }).status, "ANIMATED");
  const js = buildVerdict({ cdpAvailable: true, jsMotionElements: 2 });
  assert.equal(js.status, "ANIMATED");
  assert.match(js.text, /anim-verify --mode js/);
  assert.equal(buildVerdict({ cdpAvailable: true, rafCalls: RAF_LOOP_THRESHOLD, canvasCount: 1 }).status, "ANIMATED");
  const idle = buildVerdict({ cdpAvailable: true, rafCalls: RAF_LOOP_THRESHOLD * 5 });
  assert.equal(idle.status, "STATIC", "an idle rAF loop without canvas is not motion");
  assert.match(idle.text, /moved nothing measurable/);
});

test("anim-verify: an animation that moves no measured channel is UNVERIFIED, not MATCH", () => {
  const colorOnly = { animCount: 1, spec: [{ duration: 800, easing: "ease", delay: 0, props: ["backgroundColor"] }], samples: still(9) };
  const v = judge(colorOnly, structuredClone(colorOnly));
  assert.equal(v.status, "UNVERIFIED");
  assert.match(v.reason, /backgroundColor/);
});

test("mirror paths: hostile URLs cannot escape the mirror folder", () => {
  const root = mkdtempSync(join(tmpdir(), "ditto-mirror-"));
  for (const u of ["https://cdn.evil.com/a/..%2f..%2f..%2fPWNED.txt", "https://cdn.evil.com/..%5c..%5cPWNED.txt", "https://cdn.evil.com/%2e%2e/%2e%2e/PWNED.txt"]) {
    const rel = cdnLocalPath(u);
    assert.ok(rel.startsWith("_cdn/cdn.evil.com/"), `${u} -> ${rel}`);
    const dest = safeDest(root, rel);
    assert.ok(dest && dest.startsWith(root), `${u} -> ${dest}`);
  }
  assert.equal(urlToLocalPath("https://site.com/..%2f..%2fetc%2fpasswd", "https://site.com"), "etc/passwd");
  assert.equal(safeDest(root, "../outside.txt"), null);
  assert.equal(safeDest(root, "/abs/outside.txt"), null);
  assert.equal(decodePath("/a/./b/../c"), "/a/b/c");
});

test("mirror paths: private and loopback hosts are refused", () => {
  for (const h of ["localhost", "localhost:3000", "127.0.0.1", "10.1.2.3:80", "192.168.0.1", "172.20.0.1", "169.254.169.254", "[::1]:8080", "[fd00::1]", "0.0.0.0"]) {
    assert.equal(isPrivateHost(h), true, h);
  }
  for (const h of ["cdn.example.com", "8.8.8.8", "172.32.0.1", "[2606:4700::1111]"]) assert.equal(isPrivateHost(h), false, h);
});

test("scripts started through a junction or symlink still run main", () => {
  const dir = mkdtempSync(join(tmpdir(), "ditto-link-"));
  const link = join(dir, "lnk");
  symlinkSync(join(ROOT, "scripts"), link, "junction");
  for (const name of ["anim-inventory.mjs", "anim-verify.mjs"]) {
    const r = spawnSync(process.execPath, [join(link, name)], { encoding: "utf8", timeout: 30000 });
    assert.equal(r.status, 1, `${name}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /Usage/, name);
  }
  assert.equal(isMain(import.meta.url, join(ROOT, "package.json")), false);
});

test("doctor: old Node fails, a missing Playwright names the install command", async () => {
  const { diagnose, formatReport } = await import("../scripts/doctor.mjs");
  const empty = mkdtempSync(join(tmpdir(), "ditto-doctor-"));
  const old = await diagnose({ cwd: empty, launch: false, nodeVersion: "18.19.0" });
  assert.equal(old.ready, false);
  assert.equal(old.checks.find((c) => c.id === "node").ok, false);
  const report = formatReport({
    ready: false,
    checks: [{ id: "playwright", required: true, ok: false, detail: "not found", fix: "npm i -D playwright && npx playwright install chromium" }],
  });
  assert.match(report, /FAIL\s+playwright/);
  assert.match(report, /fix: npm i -D playwright && npx playwright install chromium/);
  assert.match(report, /Not ready/);
});

test("cli: help lists the tools, unknown commands exit 1, aliases resolve", () => {
  const cli = join(ROOT, "cli", "ditto.mjs");
  const help = spawnSync(process.execPath, [cli, "help"], { encoding: "utf8", timeout: 30000 });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /ditto doctor/);
  assert.match(help.stdout, /ditto run <url>/);
  const bad = spawnSync(process.execPath, [cli, "no-such-tool"], { encoding: "utf8", timeout: 30000 });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Unknown command/);
  const recon = spawnSync(process.execPath, [cli, "recon", "--help"], { encoding: "utf8", timeout: 30000 });
  assert.match(`${recon.stdout}${recon.stderr}`, /recon-site/);
});

test("cli: every tool answers --help with its usage, in English, without starting work", () => {
  // cli/ditto.mjs runs on import, so the tool list comes from its own help text.
  const cli = join(ROOT, "cli", "ditto.mjs");
  const help = spawnSync(process.execPath, [cli, "help"], { encoding: "utf8", timeout: 30000 });
  const tools = help.stdout.match(/^Tools: (.+)$/m)[1].split(", ");
  assert.ok(tools.length >= 20, `expected the full tool list, got ${tools.length}`);
  for (const tool of tools) {
    const r = spawnSync(process.execPath, [cli, tool, "--help"], { encoding: "utf8", timeout: 15000, cwd: ROOT });
    const text = `${r.stdout}${r.stderr}`;
    assert.notEqual(r.status, null, `${tool} --help did not exit (a server or a browser kept running)`);
    assert.match(text, /\.mjs/, `${tool} --help shows no usage: ${text.slice(0, 120)}`);
    assert.doesNotMatch(text, /serving |[ãçõé]|obrigat/, `${tool} --help started work or is not in English`);
  }
});

test("plugin: manifest, marketplace and root SKILL.md agree on the name", () => {
  const plugin = JSON.parse(readFileSync(join(ROOT, ".claude-plugin", "plugin.json"), "utf8"));
  const market = JSON.parse(readFileSync(join(ROOT, ".claude-plugin", "marketplace.json"), "utf8"));
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const skill = readFileSync(join(ROOT, "SKILL.md"), "utf8");
  assert.equal(plugin.name, "ditto");
  assert.equal(market.plugins[0].name, plugin.name);
  assert.equal(market.plugins[0].source, "./");
  assert.equal(plugin.version, pkg.version);
  assert.match(skill, /^---\r?\nname: ditto\r?\n/);
});

test("dembrandt map: measured roles, type scale, spacing and shadows land in design-dna.json", async () => {
  const { dnaFromDembrandt } = await import("../scripts/lib/dembrandt-map.mjs");
  const raw = JSON.parse(readFileSync(join(ROOT, "test", "fixtures", "dembrandt-brand.json"), "utf8"));
  const dna = dnaFromDembrandt(raw, { url: "http://127.0.0.1/brand.html" });
  const ds = dna.design_system;
  assert.equal(ds.color.accent.hex, "#ff7a1a");
  assert.equal(ds.color.surface.background, "#f7f5f0");
  assert.equal(ds.color.secondary.hex, "#5b3df5", "the CTA colour is kept even when dembrandt calls another colour primary");
  assert.equal(ds.typography.font_families.heading, "Arial");
  assert.equal(ds.typography.font_families.body, "Georgia");
  assert.equal(ds.typography.type_scale.display.size, "64px");
  assert.match(ds.spacing.scale, /^4px, /);
  assert.equal(ds.shape.border_radius.medium, "14px");
  assert.match(ds.elevation.levels.low, /rgba\(17,24,39,0\.06\)/);
  assert.equal(dna._dembrandt_signals.palette.length, 3);
});

test("rebrand theme: brand fills every colour and font role, the target keeps its rhythm", async () => {
  const { dnaFromDembrandt } = await import("../scripts/lib/dembrandt-map.mjs");
  const { buildTheme, parseBrand } = await import("../scripts/rebrand-theme.mjs");
  const raw = JSON.parse(readFileSync(join(ROOT, "test", "fixtures", "dembrandt-brand.json"), "utf8"));
  const brand = parseBrand(readFileSync(join(ROOT, "examples", "rebrand", "brand.tokens.example.json"), "utf8"));
  const { css, swaps } = buildTheme(dnaFromDembrandt(raw), brand);
  assert.match(css, /--color-primary: #0f766e;/);
  assert.match(css, /--color-accent: #f43f5e;/);
  assert.match(css, /--font-heading: "Fraunces"/);
  assert.match(css, /--text-display: 64px;\s+\/\* target DNA \*\//);
  assert.match(css, /--radius-md: 14px;/);
  const themeBlock = css.slice(css.indexOf("@theme"));
  assert.doesNotMatch(themeBlock, /#ff7a1a|#5b3df5|#111827|#f7f5f0/i, "no target colour survives inside @theme");
  assert.doesNotMatch(css, /\[object Object\]/);
  assert.ok(swaps.some((s) => s.role === "accent" && s.target === "#ff7a1a" && s.brand === "#f43f5e"));
  assert.throws(() => parseBrand('{"color":{"primary":"#123456"}}'), /needs hex colours for: ink, surface/);
  const commented = parseBrand('{\n "color": {\n  "primary": "#111111", // main\n  "ink": "#222222",\n  "surface": "#ffffff"\n }\n}');
  assert.equal(commented.color.primary, "#111111");
});

test("rebrand theme: values measured on a hostile page cannot break out of the stylesheet", async () => {
  const { buildTheme, safeValue } = await import("../scripts/rebrand-theme.mjs");
  const dna = { meta: { source_references: "https://x.test/*/ a{}" }, design_system: {
    shape: { border_radius: { small: "4px; } body { display:none", medium: "8px" } },
    elevation: { levels: { low: "0 1px 2px red /* x */" } }, motion: { easing: "cubic-bezier(.2,.8,.2,1)" } } };
  const brand = { name: "Evil */ .x{}", color: { primary: "#111111", ink: "#222222", surface: "#ffffff", accent: "red;}" }, font: { heading: 'A";}\\' } };
  const { css } = buildTheme(dna, brand);
  const body = css.slice(css.indexOf("@theme"));
  assert.equal((body.match(/\{/g) || []).length, 1, "exactly one block opens");
  assert.equal((body.match(/\}/g) || []).length, 1, "exactly one block closes");
  assert.equal((css.match(/\*\//g) || []).length, (css.match(/\/\*/g) || []).length, "every comment closes once");
  assert.match(body, /--radius-md: 8px;/);
  assert.doesNotMatch(body, /--radius-sm|--shadow-low|--color-accent: red/);
  assert.match(body, /--ease-brand: cubic-bezier\(\.2,\.8,\.2,1\);/);
  assert.equal(safeValue("12px"), "12px");
  assert.equal(safeValue("1px}"), "");
});

test("brand-dna: only an allowlist of environment variables reaches dembrandt", async () => {
  const { dembrandtEnv } = await import("../scripts/brand-dna.mjs");
  const env = dembrandtEnv({ Path: "C:/bin", USERPROFILE: "C:/u", DEMBRANDT_KEY: "k", OPENAI_API_KEY: "o", GITHUB_TOKEN: "g", PLAYWRIGHT_BROWSERS_PATH: "p" }, 9222);
  assert.deepEqual(Object.keys(env).sort(), ["BROWSER_CDP_ENDPOINT", "DEMBRANDT_NO_HEADED_FALLBACK", "PLAYWRIGHT_BROWSERS_PATH", "Path", "USERPROFILE"]);
  assert.equal(env.BROWSER_CDP_ENDPOINT, "http://127.0.0.1:9222");
});

test("cli: tool names cannot point outside the scripts folder", () => {
  const cli = join(ROOT, "cli", "ditto.mjs");
  for (const name of ["../package", "lib/is-main", "lib\\is-main", "..\\cli\\ditto"]) {
    const r = spawnSync(process.execPath, [cli, name], { encoding: "utf8", timeout: 20000 });
    assert.equal(r.status, 1, name);
    assert.match(r.stderr, /Unknown command/, name);
  }
});

test("run report: text from the target page is escaped, no slider without a frozen copy", async () => {
  const { renderReport } = await import("../scripts/lib/report-html.mjs");
  const evil = '<img src=x onerror="alert(1)">';
  const html = renderReport({ url: "https://example.test/?q=<script>", generatedAt: "2026-01-01T00:00:00Z", seconds: 3,
    original: { captures: [{ signals: { title: evil, frameworks: { gsap: true }, counts: {} } }] },
    frozen: null, diff: null, inventory: { status: "STATIC", verdict: evil, transitions: [{ cls: evil, prop: "opacity", dur: "0.2s", easing: "ease" }] },
    mirrorOk: false, shots: { "original-1440": "RECON/screenshots/original-1440.png" } });
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /\?q=<script>/);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.doesNotMatch(html, /class="cmp"/, "no slider when there is nothing to compare");
  assert.match(html, /class="shot"/);
  assert.match(html, /gsap/);
});

test("run report: --clone labels the rebuild, escapes its URL and shows the diff map only when pixels differ", async () => {
  const { renderReport } = await import("../scripts/lib/report-html.mjs");
  const base = { url: "http://127.0.0.1:1/original.html", generatedAt: "2026-01-01T00:00:00Z", seconds: 3,
    original: { captures: [{ signals: { title: "Demo", frameworks: {}, counts: {} } }] }, frozen: null, inventory: null, mirrorOk: false,
    shots: { "original-1440": "o.png", "copy-1440": "c.png", "diff-1440": "d.png" } };
  const cloneUrl = "http://127.0.0.1:2/it's<b>.html";
  const html = renderReport({ ...base, cloneUrl, diff: { visualScore: 4, diffPixelRatio: 0.0515 } });
  assert.match(html, /<span class="tag r">your clone<\/span>/);
  assert.match(html, /your clone close, with gaps/);
  assert.doesNotMatch(html, /frozen copy/);
  assert.doesNotMatch(html, /it's<b>/, "the clone URL is escaped");
  assert.match(html, /--clone &#39;http:\/\/127\.0\.0\.1:2\/it%27s&lt;b&gt;\.html&#39;/, "next command single-quotes the clone URL (its quote as %27), then HTML-escapes it");
  assert.match(html, /Where they differ[\s\S]*src="d\.png"[\s\S]*5\.15%/);
  const same = renderReport({ ...base, cloneUrl, diff: { visualScore: 5, diffPixelRatio: 0 } });
  assert.doesNotMatch(same, /Where they differ/, "no empty diff map when nothing differs");
  const frozen = renderReport({ ...base, mirrorOk: true, diff: { visualScore: 5, diffPixelRatio: 0 } });
  assert.match(frozen, /<span class="tag r">frozen copy<\/span>/);
});

test("audit-clone: tracking regex skips omega( and saga( but catches window.ga(", () => {
  const dir = mkdtempSync(join(tmpdir(), "ditto-audit-"));
  writeFileSync(join(dir, "a.js"), "const x = omega(1);\nsaga (2);\nwindow.ga('send');\nga('create');\n");
  const out = join(dir, "AUDIT.md");
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "audit-clone.mjs"), "--project", dir, "--out", out], { encoding: "utf8", timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  const hits = readFileSync(out, "utf8").split("\n").filter((l) => l.includes("Google Analytics"));
  assert.equal(hits.length, 2, hits.join("\n"));
});

test("rebrand theme: a line break in a font name cannot end the CSS string and drop the declaration", async () => {
  const { buildTheme, fontStack } = await import("../scripts/rebrand-theme.mjs");
  assert.equal(fontStack("Fra\nunces", "serif"), '"Fra unces", serif');
  assert.equal(fontStack("Inter\r\n\f Display ", "sans-serif"), '"Inter Display", sans-serif');
  assert.equal(fontStack("\n\r", "serif"), "", "a name that is only line breaks writes no declaration");
  const { css } = buildTheme({ design_system: {} }, { color: { primary: "#111111", ink: "#222222", surface: "#ffffff" }, font: { heading: "Fra\nunces", body: "A\rB" } });
  assert.match(css, /--font-heading: "Fra unces", ui-sans-serif/);
  assert.match(css, /--font-body: "A B", ui-sans-serif/);
  for (const line of css.split("\n")) assert.equal((line.match(/"/g) || []).length % 2, 0, `every string closes on its own line: ${line}`);
});

test("run report: the suggested command keeps the URL literal in a POSIX shell and in PowerShell", async (t) => {
  const { shellUrl } = await import("../scripts/lib/report-html.mjs");
  const url = "https://x.test/it's’;Write-Output PWNED;‘b‚‛?a=$HOME&b=`id`;c=\"d\"!e $(whoami)";
  const want = url.replace(/['‘’‚‛]/g, "%27");
  assert.equal((want.match(/%27/g) || []).length, 5, "the ASCII quote and the four typographic ones");
  const q = shellUrl(url);
  assert.equal(q, `'${want}'`);
  const sh = spawnSync("sh", ["-c", `printf %s ${q}`], { encoding: "utf8", timeout: 20000 });
  if (sh.error) t.diagnostic("no sh on PATH, POSIX check skipped");
  else assert.equal(sh.stdout, want, "sh prints the URL unchanged");
  const ps = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(`[Console]::Out.Write(${q})`, "utf16le").toString("base64")], { encoding: "utf8", timeout: 30000 });
  if (ps.error) t.diagnostic("no powershell on PATH, PowerShell check skipped");
  else assert.equal(ps.stdout, want, "PowerShell prints the URL unchanged");
});

test("run: --out, --clone and --port without a value stop with an error and write nothing", async () => {
  const { parseRunArgs } = await import("../scripts/run.mjs");
  assert.deepEqual(parseRunArgs(["https://x.test/", "--out=dir"]), { argv: ["https://x.test/", "--out", "dir"] });
  assert.equal(parseRunArgs(["https://x.test/", "--out"]).error, "--out needs a value");
  assert.equal(parseRunArgs(["https://x.test/", "--out="]).error, "--out needs a value");
  assert.equal(parseRunArgs(["https://x.test/", "--out", "--no-mirror"]).error, "--out needs a value");
  assert.equal(parseRunArgs(["https://x.test/", "--port"]).error, "--port needs a value");
  assert.equal(parseRunArgs(["https://x.test/", "--clone", ""]).error, "--clone needs a value");
  assert.equal(parseRunArgs(["https://x.test/", "--out", "a", "--out"]).error, "--out needs a value", "a repeated flag is checked too");
  assert.deepEqual(parseRunArgs(["https://x.test/", "--out", "a", "--port", "0"]), { argv: ["https://x.test/", "--out", "a", "--port", "0"] });
  const cwd = mkdtempSync(join(tmpdir(), "ditto-run-args-"));
  for (const extra of [["--out"], ["--out="], ["--out", "--no-mirror"]]) {
    const r = spawnSync(process.execPath, [join(ROOT, "scripts", "run.mjs"), "https://example.test/", ...extra], { cwd, encoding: "utf8", timeout: 20000 });
    assert.equal(r.status, 1, extra.join(" "));
    assert.match(r.stderr, /--out needs a value/, extra.join(" "));
  }
  assert.deepEqual(readdirSync(cwd), [], "no output folder was created");
});

test("run: a second run into the same --out clears the previous run's screenshots and JSON, and nothing else", async () => {
  const { runArtifacts } = await import("../scripts/run.mjs");
  const out = mkdtempSync(join(tmpdir(), "ditto-run-stale-"));
  const recon = join(out, "RECON");
  mkdirSync(join(recon, "screenshots"), { recursive: true });
  const stale = runArtifacts(recon);
  assert.ok(stale.some((f) => f.endsWith("frozen-1440.png")) && stale.some((f) => f.endsWith("anim-inventory.json")));
  for (const f of stale) writeFileSync(f, "old run");
  writeFileSync(join(recon, "notes.txt"), "mine");
  writeFileSync(join(recon, "screenshots", "keep.png"), "mine");
  // The page cannot load and no browser is found, so the first step fails; the clean-up has already happened by then.
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "run.mjs"), "http://127.0.0.1:1/", "--out", out, "--no-mirror"],
    { encoding: "utf8", timeout: 90000, env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(out, "no-browsers") } });
  assert.notEqual(r.status, null, "run finished before the timeout");
  for (const f of stale) assert.equal(existsSync(f) && readFileSync(f, "utf8") === "old run", false, `stale ${f}`);
  assert.equal(readFileSync(join(recon, "notes.txt"), "utf8"), "mine");
  assert.equal(readFileSync(join(recon, "screenshots", "keep.png"), "utf8"), "mine");
});
