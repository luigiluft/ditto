// Maps dembrandt's DTCG output (`dembrandt <url> --json-only --dtcg`) onto Ditto's design-dna.json.
// Only measured values are carried over; the role dembrandt assigned stays visible next to each value, and anything
// dembrandt did not measure stays "" for the manual Analyze step.
import { skeleton, enrich, flattenRecon } from "../dna-scaffold.mjs";

const hexOf = (token) => token?.$value?.hex || (typeof token?.$value === "string" ? token.$value : "");
const px = (v) => (v && typeof v === "object" && "value" in v ? `${v.value}${v.unit || ""}` : v == null ? "" : String(v));
const countOf = (token) => {
  const m = /Count:\s*(\d+)/.exec(token?.$description || "");
  return m ? parseInt(m[1], 10) : null;
};
const entries = (group) => Object.entries(group || {}).filter(([k, v]) => !k.startsWith("$") && v && typeof v === "object");

function shadowCss(token) {
  const layers = Array.isArray(token?.$value) ? token.$value : token?.$value ? [token.$value] : [];
  return layers.map((l) => {
    const c = l.color || {};
    const rgb = (c.components || []).map((n) => Math.round(n * 255));
    const color = rgb.length === 3 ? `rgba(${rgb.join(",")},${c.alpha ?? 1})` : c.hex || "";
    return [px(l.offsetX), px(l.offsetY), px(l.blur), px(l.spread), color].filter(Boolean).join(" ");
  }).join(", ");
}

export function dnaFromDembrandt(raw, { url = "", recon = null, name = "" } = {}) {
  let dna = skeleton(name);
  if (recon) dna = enrich(dna, flattenRecon(recon));
  const ds = dna.design_system;
  const meta = raw?.$extensions?.["com.dembrandt"] || {};

  // colour: dembrandt's semantic roles first, then the measured palette with its usage counts
  const sem = raw?.color?.semantic || {};
  if (hexOf(sem.primary)) ds.color.primary = { hex: hexOf(sem.primary), role: "primary (dembrandt semantic role)" };
  if (hexOf(sem.accent)) ds.color.accent = { hex: hexOf(sem.accent), role: "accent (dembrandt semantic role)" };
  if (hexOf(sem.secondary)) ds.color.secondary = { hex: hexOf(sem.secondary), role: "secondary (dembrandt semantic role)" };
  if (hexOf(sem.background)) ds.color.surface.background = hexOf(sem.background);
  const palette = entries(raw?.color?.palette).map(([id, t]) => ({ id, hex: hexOf(t), count: countOf(t), note: t.$description || "" }))
    .filter((p) => p.hex);
  const taken = new Set([ds.color.primary.hex, ds.color.accent.hex, ds.color.surface.background, hexOf(sem.text)].filter(Boolean));
  const secondary = palette.find((p) => !taken.has(p.hex));
  if (!ds.color.secondary.hex && secondary) ds.color.secondary = { hex: secondary.hex, role: `most used palette colour not in another role (${secondary.note})` };

  // typography: families and the measured type styles
  const fam = entries(raw?.typography?.["font-family"]).map(([, t]) => t.$value).filter(Boolean);
  const styles = Object.fromEntries(entries(raw?.typography?.style).map(([id, t]) => [id, t.$value || {}]));
  const familyOf = (s) => {
    const ref = /\{typography\.font-family\.([^}]+)\}/.exec(s?.fontFamily || "");
    return ref ? raw.typography["font-family"][ref[1]]?.$value || "" : s?.fontFamily || "";
  };
  const slot = (s) => ({ size: px(s.fontSize), weight: s.fontWeight != null ? String(s.fontWeight) : "", line_height: s.lineHeight != null ? String(s.lineHeight) : "", tracking: px(s.letterSpacing) });
  const pick = (re) => Object.entries(styles).find(([id]) => re.test(id))?.[1];
  const display = pick(/display/), h1 = pick(/heading-1|h1/), h2 = pick(/heading-2|h2/), h3 = pick(/heading-3|h3/);
  const body = pick(/body(?!-small)/), small = pick(/body-small|small/), caption = pick(/caption/);
  if (display) ds.typography.type_scale.display = slot(display);
  if (h1) ds.typography.type_scale.heading_1 = slot(h1);
  if (h2) ds.typography.type_scale.heading_2 = slot(h2);
  if (h3) ds.typography.type_scale.heading_3 = slot(h3);
  if (body) ds.typography.type_scale.body = slot(body);
  if (small) ds.typography.type_scale.body_small = slot(small);
  if (caption) ds.typography.type_scale.caption = slot(caption);
  const headingFamily = familyOf(display || h1 || h2);
  const bodyFamily = familyOf(body);
  if (headingFamily) ds.typography.font_families.heading = headingFamily;
  if (bodyFamily) ds.typography.font_families.body = bodyFamily;

  // spacing, radius, shadow
  const spacing = entries(raw?.spacing).map(([, t]) => t.$value).filter(Boolean).map(px);
  if (spacing.length) {
    ds.spacing.scale = spacing.join(", ");
    ds.spacing.base_unit = spacing[0];
  }
  const radii = entries(raw?.radius).map(([, t]) => px(t.$value)).filter(Boolean);
  const nums = radii.map((r) => parseFloat(r)).filter((n) => !Number.isNaN(n)).sort((a, b) => a - b);
  if (nums.length) {
    const pill = nums.find((n) => n >= 999);
    const normal = nums.filter((n) => n < 999);
    ds.shape.border_radius.small = normal.length ? `${normal[0]}px` : "";
    ds.shape.border_radius.medium = normal.length ? `${normal[Math.floor(normal.length / 2)]}px` : "";
    ds.shape.border_radius.large = normal.length ? `${normal[normal.length - 1]}px` : "";
    if (pill) ds.shape.border_radius.pill = `${pill}px`;
  }
  const shadows = entries(raw?.shadow).map(([, t]) => shadowCss(t)).filter(Boolean);
  if (shadows.length) {
    ds.elevation.levels.low = shadows[0];
    ds.elevation.levels.medium = shadows[Math.min(1, shadows.length - 1)];
    ds.elevation.levels.high = shadows[shadows.length - 1];
  }

  // motion, when dembrandt measured it
  const motion = raw?.motion || raw?.transition || null;
  if (motion) {
    const durations = entries(motion.duration || motion).map(([, t]) => px(t.$value)).filter(Boolean);
    const easings = entries(motion.easing || motion["cubic-bezier"] || {}).map(([, t]) => (Array.isArray(t.$value) ? `cubic-bezier(${t.$value.join(",")})` : String(t.$value || ""))).filter(Boolean);
    if (easings.length) ds.motion.easing = easings[0];
    if (durations.length) ds.motion.duration_scale.normal = durations[0];
  }

  const metaSource = typeof meta.source === "string" ? meta.source : meta.source?.url || "";
  dna.meta.source_references = dna.meta.source_references || url || metaSource;
  dna.meta.created_at = new Date().toISOString();
  dna._dembrandt_signals = {
    tool: `dembrandt ${meta.toolVersion || ""}`.trim(),
    extracted_at: meta.extractedAt || "",
    palette,
    font_families: fam,
    type_styles: Object.keys(styles),
    spacing,
    radii,
    shadows,
  };
  dna._dembrandt_note = "Colour roles, type scale, spacing, radii and shadows were measured by dembrandt on the rendered page " +
    "(evidence level SOURCE for the values; the ROLE labels are dembrandt's inference, check them against the screenshots). " +
    "design_style and visual_effects still need the manual Analyze step.";
  return dna;
}
