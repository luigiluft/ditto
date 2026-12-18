#!/usr/bin/env node
// rebrand-theme — "keep the DNA, swap the skin" as a file: a Tailwind v4 @theme that keeps the target's measured
// rhythm (type scale, spacing, radii, shadows, motion) and fills every colour and font ROLE with your brand.
//
// Usage: node rebrand-theme.mjs --dna design-dna.json --brand brand.tokens.json --out theme.css
//   design-dna.json   from brand-dna.mjs (dembrandt measurements) or dna-scaffold.mjs + manual Analyze
//   brand.tokens.json your brand by role (see references/BRAND_TOKENS.md and examples/rebrand/)
// Every line of the output says where its value came from: "brand" or "target DNA".
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isMain, runMain } from "./lib/is-main.mjs";

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

// Strips // comments so the commented example in BRAND_TOKENS.md can be pasted as is.
export function parseBrand(text) {
  const clean = text.replace(/^\s*\/\/.*$/gm, "").replace(/([^:"'\\])\/\/[^\n"]*$/gm, "$1");
  const brand = JSON.parse(clean);
  const missing = ["primary", "ink", "surface"].filter((k) => !HEX.test(brand?.color?.[k] || ""));
  if (missing.length) throw new Error(`brand.tokens.json needs hex colours for: ${missing.join(", ")}`);
  return brand;
}

// A line break inside a CSS string ends it as a bad string and drops the declaration, so it becomes a space.
export const fontStack = (name, fallback) => {
  const family = String(name ?? "").replace(/["\\;{}]/g, "").replace(/[\r\n\f]+/g, " ").replace(/\s{2,}/g, " ").trim();
  return family ? `"${family}", ${fallback}` : "";
};
// Values measured on a third-party page end up in a stylesheet the user imports: anything that could close the
// declaration, the block or a comment is dropped rather than written.
export const safeValue = (v) => { const s = String(v ?? "").trim(); return /[;{}\\<>]|\/\*|\*\//.test(s) ? "" : s; };
const safeComment = (v) => String(v ?? "").replace(/\*\//g, "* /").replace(/\/\*/g, "/ *").replace(/[\r\n]+/g, " ");

export function buildTheme(dna, brand) {
  const ds = dna.design_system || {};
  const lines = [];
  const swaps = [];
  const put = (name, raw, source) => {
    const value = safeValue(raw);
    if (value) lines.push(`  ${`${name}: ${value};`.padEnd(54)} /* ${safeComment(source)} */`);
  };

  const c = brand.color || {};
  const target = ds.color || {};
  const role = (name, brandHex, targetHex, label) => {
    put(name, brandHex, `brand ${label}`);
    if (brandHex && targetHex) swaps.push({ role: label, target: targetHex, brand: brandHex });
  };
  lines.push("  /* Colours: every role comes from your brand */");
  role("--color-primary", c.primary, target.primary?.hex, "primary");
  role("--color-secondary", c.secondary || c.primary, target.secondary?.hex, "secondary");
  role("--color-accent", c.accent || c.primary, target.accent?.hex, "accent");
  role("--color-background", c.surface, target.surface?.background, "surface");
  role("--color-surface", c.surface_2 || c.surface, target.surface?.card, "surface_2");
  role("--color-text", c.ink, "", "ink");
  role("--color-border", c.rule, "", "rule");

  const f = brand.font || {};
  const tf = ds.typography?.font_families || {};
  lines.push("", "  /* Fonts: your brand's families in the target's slots */");
  put("--font-heading", fontStack(f.heading, "ui-sans-serif, system-ui, sans-serif"), `brand heading (target used ${tf.heading || "?"})`);
  put("--font-body", fontStack(f.body, "ui-sans-serif, system-ui, sans-serif"), `brand body (target used ${tf.body || "?"})`);
  put("--font-mono", fontStack(f.mono, "ui-monospace, monospace"), "brand mono");

  const scale = ds.typography?.type_scale || {};
  const typeLines = [];
  for (const [slot, s] of Object.entries(scale)) {
    if (!s?.size) continue;
    const id = slot.replace(/_/g, "-");
    typeLines.push([`--text-${id}`, s.size], [`--text-${id}--line-height`, s.line_height], [`--text-${id}--letter-spacing`, s.tracking], [`--text-${id}--font-weight`, s.weight]);
  }
  if (typeLines.length) {
    lines.push("", "  /* Type scale: the target's measured rhythm */");
    for (const [n, v] of typeLines) put(n, v, "target DNA");
  }

  const spacing = String(ds.spacing?.scale || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (spacing.length) {
    lines.push("", "  /* Spacing: the target's measured steps */");
    spacing.forEach((v, i) => put(`--spacing-${i + 1}`, v, "target DNA"));
  }
  const r = ds.shape?.border_radius || {};
  const e = ds.elevation?.levels || {};
  const m = ds.motion || {};
  if (r.small || r.medium || r.large || r.pill || e.low || m.easing) lines.push("", "  /* Shape, depth and motion: the target's */");
  put("--radius-sm", r.small, "target DNA");
  put("--radius-md", r.medium, "target DNA");
  put("--radius-lg", r.large, "target DNA");
  put("--radius-pill", r.pill, "target DNA");
  put("--shadow-low", e.low, "target DNA");
  put("--shadow-medium", e.medium, "target DNA");
  put("--shadow-high", e.high, "target DNA");
  put("--ease-brand", m.easing, "target DNA");
  put("--duration-normal", m.duration_scale?.normal, "target DNA");

  const css = `/*
 * Rebrand theme for ${safeComment(brand.name || "your brand")}: the target's rhythm, your skin.
 * Source DNA: ${safeComment(dna.meta?.source_references || "unknown")}${dna._dembrandt_signals ? ` (measured by ${safeComment(dna._dembrandt_signals.tool)})` : ""}
 * Colour roles swapped: ${safeComment(swaps.map((s) => `${s.role} ${s.target} -> ${s.brand}`).join(", ") || "none")}
 */
@import "tailwindcss";

@theme {
${lines.join("\n")}
}
`;
  return { css, swaps };
}

async function main() {
  const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
  const dnaPath = arg("dna"), brandPath = arg("brand"), out = arg("out", "theme.css");
  if (!dnaPath || !brandPath) {
    console.error("Usage: node rebrand-theme.mjs --dna design-dna.json --brand brand.tokens.json --out theme.css");
    process.exit(1);
  }
  const dna = JSON.parse(readFileSync(dnaPath, "utf8"));
  const brand = parseBrand(readFileSync(brandPath, "utf8"));
  const { css, swaps } = buildTheme(dna, brand);
  const outPath = resolve(out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, css);
  console.log(`rebrand-theme: ${outPath}`);
  for (const s of swaps) console.log(`  ${s.role.padEnd(10)} ${s.target} -> ${s.brand}`);
}

if (isMain(import.meta.url)) runMain("rebrand-theme", main);
