// report.html for `ditto run`: one self-contained page (inline CSS and JS, screenshots by relative path).
// Every string that came from the target page is escaped; the page runs no third-party code.

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// A URL for a command the user pastes. Single quotes keep every character literal in bash, zsh and PowerShell alike.
// The characters that can end them are written as %27, which the URL accepts in their place: the ASCII quote, and
// the typographic ones (U+2018 to U+201B) that PowerShell also reads as a single quote.
// cmd.exe gives single quotes no meaning, so it is not covered.
export const shellUrl = (u) => `'${String(u).replace(/['‘’‚‛]/g, "%27")}'`;

function verdictTone(score) {
  if (score == null) return { tone: "muted", word: "not measured" };
  if (score >= 4.5) return { tone: "good", word: "pixel-close" };
  if (score >= 3) return { tone: "warn", word: "close, with gaps" };
  return { tone: "bad", word: "diverges" };
}

function slider(id, before, after, label, copyName) {
  if (!before) return "";
  if (!after) return `<figure class="shot"><img src="${esc(before)}" alt="original at ${esc(label)}"><figcaption>original · ${esc(label)}</figcaption></figure>`;
  return `<figure class="cmp" id="${id}" style="--pos:50%">
  <img class="after" src="${esc(after)}" alt="${esc(copyName)} at ${esc(label)}">
  <div class="before"><img src="${esc(before)}" alt="original at ${esc(label)}"></div>
  <div class="handle" aria-hidden="true"><span></span></div>
  <input type="range" min="0" max="100" value="50" step="0.1" aria-label="Before and after, ${esc(label)}">
  <span class="tag l">original</span><span class="tag r">${esc(copyName)}</span>
  <figcaption>${esc(label)} · drag to compare</figcaption>
</figure>`;
}

export function renderReport({ url, generatedAt, seconds, original, frozen, diff, inventory, mirrorOk, shots, cloneUrl = null }) {
  const copyName = cloneUrl ? "your clone" : "frozen copy";
  const sig = original?.captures?.[0]?.signals || {};
  const fw = Object.entries(sig.frameworks || {}).filter(([, on]) => on).map(([k]) => k);
  const counts = sig.counts || {};
  const v = verdictTone(diff?.visualScore);
  const consoleErrors = (original?.console?.errors?.length || 0) + (original?.console?.pageErrors?.length || 0);
  const motionRows = [];
  for (const t of inventory?.transitions?.slice(0, 8) || []) motionRows.push(["CSS transition", t.cls || t.selector || "", `${t.prop || ""} ${t.dur || ""} ${t.easing || ""}`]);
  for (const a of inventory?.cdpAnimations?.slice(0, 8) || []) motionRows.push([a.type || "animation", a.node || a.hint || a.name || "", `${a.name || ""} ${a.duration != null ? `${a.duration} ms` : ""} ${a.easing || ""}`]);
  for (const j of inventory?.jsMotion?.slice(0, 6) || []) motionRows.push(["JavaScript", j.selector || j.tag || "", `${j.changes} style changes on ${j.prop || "transform"}`]);
  const q = shellUrl(url);
  const cq = cloneUrl ? shellUrl(cloneUrl) : "http://127.0.0.1:4173/";
  const nextCmds = [
    `ditto verify --original ${q} --clone ${cq} --selector "<element>"`,
    `ditto dna --recon RECON/original-recon.json --out design-dna.json`,
    `ditto brand --url ${q} --out DNA`,
  ];
  const stat = (n, label) => `<div class="stat"><b>${esc(n)}</b><span>${esc(label)}</span></div>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ditto report · ${esc(sig.title || url)}</title>
<style>
:root{--bg:#0b0d12;--panel:#12151c;--line:#232835;--ink:#e8ebf2;--dim:#8b93a7;--good:#3ddc97;--warn:#ffb547;--bad:#ff5d6c;--accent:#8b7cff}
*{box-sizing:border-box}html{background:var(--bg)}
body{margin:0;color:var(--ink);font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:1180px;margin:0 auto;padding:48px 28px 96px}
header{display:flex;justify-content:space-between;gap:24px;align-items:flex-end;margin-bottom:28px}
.brand{font:600 13px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--accent)}
h1{font-size:clamp(26px,3.4vw,40px);line-height:1.1;margin:10px 0 6px;letter-spacing:-.02em;word-break:break-all}
.meta{color:var(--dim);font-size:13px}
.verdict{display:flex;align-items:center;gap:12px;padding:14px 18px;border:1px solid var(--line);border-radius:14px;background:var(--panel);white-space:nowrap}
.dot{width:10px;height:10px;border-radius:50%;background:var(--dim);box-shadow:0 0 0 4px #ffffff0d}
.good .dot{background:var(--good)}.warn .dot{background:var(--warn)}.bad .dot{background:var(--bad)}
.verdict b{font-size:22px}.verdict span{color:var(--dim);font-size:13px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin:0 0 28px}
.stat{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.stat b{display:block;font-size:22px;letter-spacing:-.01em}.stat span{color:var(--dim);font-size:12px}
h2{font-size:13px;text-transform:uppercase;letter-spacing:.12em;color:var(--dim);margin:40px 0 14px;font-weight:600}
.cmp,.shot{position:relative;margin:0;border:1px solid var(--line);border-radius:16px;overflow:hidden;background:#fff;user-select:none}
.cmp img,.shot img{display:block;width:100%;height:auto}
.cmp .before{position:absolute;inset:0;clip-path:inset(0 calc(100% - var(--pos)) 0 0)}
.cmp .handle{position:absolute;top:0;bottom:0;left:var(--pos);width:2px;margin-left:-1px;background:var(--accent);pointer-events:none}
.cmp .handle span{position:absolute;top:50%;left:50%;width:38px;height:38px;margin:-19px;border-radius:50%;background:var(--accent);box-shadow:0 6px 24px #0006}
.cmp .handle span::before{content:"‹ ›";position:absolute;inset:0;display:grid;place-items:center;color:#fff;font:700 15px/1 ui-sans-serif,system-ui;letter-spacing:4px}
.cmp input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:ew-resize;margin:0}
.tag{position:absolute;top:14px;padding:5px 10px;border-radius:999px;background:#0b0d12cc;color:#fff;font:600 11px/1 ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase;pointer-events:none}
.tag.l{left:14px}.tag.r{right:14px}
figcaption{position:absolute;bottom:12px;left:50%;transform:translateX(-50%);white-space:nowrap;padding:5px 12px;border-radius:999px;background:#0b0d12cc;color:#cfd4e0;font-size:12px;pointer-events:none}
.pair{display:grid;grid-template-columns:3fr 1fr;gap:16px;align-items:start}
table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden;font-size:13px}
td,th{padding:10px 14px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{color:var(--dim);font-weight:600}
td code{color:#cfd4e0}tr:last-child td{border-bottom:0}
.chips{display:flex;flex-wrap:wrap;gap:8px}.chip{padding:6px 12px;border-radius:999px;border:1px solid var(--line);background:var(--panel);font-size:13px}
.note{color:var(--dim);font-size:13px;margin-top:10px}
pre{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px;overflow:auto;font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;color:#cfd4e0}
@media (max-width:820px){.pair{grid-template-columns:1fr}header{flex-direction:column;align-items:flex-start}}
</style></head>
<body><main>
<header>
  <div><div class="brand">Ditto · run report</div>
  <h1>${esc(sig.title || url)}</h1>
  <div class="meta">${esc(url)} · ${esc(generatedAt.replace("T", " ").slice(0, 16))} UTC · ${esc(seconds)} s</div></div>
  <div class="verdict ${v.tone}"><i class="dot"></i><div><b>${diff ? `${esc(diff.visualScore)}/5` : "–"}</b><br><span>${esc(copyName)} ${esc(v.word)}</span></div></div>
</header>
<div class="stats">
  ${stat(diff ? `${(diff.diffPixelRatio * 100).toFixed(2)}%` : "–", "pixels differ @1440")}
  ${stat(inventory ? inventory.status : "–", "motion")}
  ${stat(fw.length ? fw.join(", ") : "none seen", "frameworks")}
  ${stat(counts.sections ?? "–", "sections")}
  ${stat(counts.images ?? "–", "images")}
  ${stat(consoleErrors, "console errors")}
</div>
<h2>Before / after</h2>
<div class="pair">
${slider("c1440", shots["original-1440"], shots["copy-1440"], "1440 px", copyName)}
${slider("c390", shots["original-390"], shots["copy-390"], "390 px", copyName)}
</div>
${cloneUrl ? `<p class="note">Left of the handle: the original. Right: your clone at <code>${esc(cloneUrl)}</code>, captured the same way at the same widths.</p>` : mirrorOk ? `<p class="note">Left of the handle: the live page. Right: the frozen local copy served from <code>MIRROR/site</code>. The copy is the safety net for the rebuild: every asset the page really requested, on disk.</p>` : `<p class="note">No frozen copy (mirror skipped or failed); showing the original only.</p>`}
${shots["diff-1440"] && diff?.diffPixelRatio > 0 ? `<h2>Where they differ</h2>
<figure class="shot"><img src="${esc(shots["diff-1440"])}" alt="Pixels that differ at 1440 px, in red"><figcaption>red = pixels that differ @1440 · ${esc((diff.diffPixelRatio * 100).toFixed(2))}%</figcaption></figure>` : ""}
<h2>What moves</h2>
${inventory ? `<p class="note" style="margin-top:0">${esc(inventory.verdict)}</p>
${motionRows.length ? `<table><tr><th>Kind</th><th>Where</th><th>What</th></tr>${motionRows.map((r) => `<tr><td>${esc(r[0])}</td><td><code>${esc(r[1])}</code></td><td>${esc(r[2])}</td></tr>`).join("")}</table>` : ""}` : `<p class="note">Animation inventory did not run.</p>`}
<h2>Next</h2>
<pre>${nextCmds.map(esc).join("\n")}</pre>
<p class="note">Files: <code>RECON/original-recon.json</code>, <code>RECON/anim-inventory.json</code>${diff ? ", <code>RECON/visual-diff-1440.json</code>" : ""}${cloneUrl ? ", <code>RECON/clone-recon.json</code>" : ""}${mirrorOk ? ", <code>MIRROR/</code>" : ""}. Generated by Ditto; no data left this machine except the page loads themselves.</p>
</main>
<script>
for (const fig of document.querySelectorAll(".cmp")) {
  const input = fig.querySelector("input");
  const set = (p) => fig.style.setProperty("--pos", p + "%");
  input.addEventListener("input", () => set(input.value));
}
</script>
</body></html>
`;
}
