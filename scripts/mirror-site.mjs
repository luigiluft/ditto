#!/usr/bin/env node
// mirror-site.mjs — 把"静态构建站"(Astro / Vite SSG / Hugo 等)的部署资产整套镜像下来，做 1:1 忠实复刻。
// 原理: 这类站的"真源码"不在 GitHub，但部署出来的静态资产(HTML + bundle + CSS + 运行时 fetch 的
//       .sog/.buf/.wasm/.riv/字体/图)就是真相。用真浏览器全程滚动一遍捕获每一个真实请求，按路径镜像同源资产。
// 用法:
//   node scripts/mirror-site.mjs --url <URL> --out <dir> [--scroll-step 700] [--settle 2500] [--max-ms 90000]
// 产物:
//   <dir>/site/...                镜像的同源资产(保留路径；目录 URL 存为 index.html)
//   <dir>/mirror-manifest.json    全部请求(同源+第三方) + 每项状态
//   <dir>/own-asset-urls.txt      同源资产路径清单
//   <dir>/third-party.json        第三方 host + 需自托管的 webfont CSS(typekit/google) 提示
// 纪律: 只搬"真实请求到的"资产，不臆造路径。第三方 CDN(字体/wasm/视频)不自动改写——按 third-party.json 人工处理。
//       后续手工: 自托管锁域名字体(典型 Typekit @import) → 改写 CSS @import 为本地 → 删追踪 → 从 site/ 作 web 根服务。
//       完整配方见 references/static-mirror.md。

import { loadPlaywright, launchChromium } from "./lib/playwright-loader.mjs";
import fs from "node:fs";
import path from "node:path";

// [PT-BR] Hosts de telemetria: nunca espelhar, mesmo com --all-hosts. Baixá-los não
// ajuda o clone e ainda reintroduz rastreamento na cópia local.
const BLOCK_HOSTS = [
  "googletagmanager.com", "google-analytics.com", "analytics.google.com",
  "doubleclick.net", "facebook.net", "facebook.com", "hotjar.com",
  "segment.io", "segment.com", "sentry.io", "clarity.ms", "cookiebot.com",
  // [PT-BR] w3.org NÃO é CDN: `http://www.w3.org/2000/svg` é um NAMESPACE XML, um
  // identificador que nunca é buscado. Reescrever isso para caminho local quebra o
  // xmlns, o arquivo deixa de ser SVG e toda `mask-image` que aponta pra ele resolve
  // como vazia — o elemento some inteiro. Custou a galeria de capacetes do Lando.
  "w3.org", "schema.org", "purl.org", "xmlns.com",
];

function parseArgs(argv) {
  const o = { url: "", out: "", scrollStep: 700, settle: 2500, maxMs: 90000, help: false,
              allHosts: false, alsoHosts: [], rewrite: true, referer: "", includeMeshes: false,
              viewports: "1440x900" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") o.help = true;
    else if (a === "--url") o.url = argv[++i] || "";
    else if (a === "--out") o.out = argv[++i] || "";
    else if (a === "--scroll-step") o.scrollStep = parseInt(argv[++i] || "700", 10);
    else if (a === "--settle") o.settle = parseInt(argv[++i] || "2500", 10);
    else if (a === "--max-ms") o.maxMs = parseInt(argv[++i] || "90000", 10);
    // [PT-BR] Site montado em Webflow/Framer/Shopify serve QUASE TUDO de CDN próprio.
    // Sem isto o espelho same-origin baixa 1 de 125 requisições e não roda offline.
    else if (a === "--all-hosts") o.allHosts = true;
    else if (a === "--also-hosts") o.alsoHosts = (argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--no-rewrite") o.rewrite = false;
    // [PT-BR] Muitos CDN de estúdio recusam requisição sem Referer (proteção de
    // hotlink) e devolvem 403 — foi o que barrou o bundle da OFF+BRAND no Lando.
    // O navegador manda esse header ao carregar a página; aqui só reproduzimos isso.
    else if (a === "--referer") o.referer = argv[++i] || "";
    // [PT-BR] Malha 3D do alvo NÃO se copia (limite da skill; a etapa 6 manda gerar a
    // nossa). Fica de fora por padrão e o que foi pulado é listado, nunca silencioso.
    else if (a === "--include-meshes") o.includeMeshes = true;
    // [PT-BR] Site responsivo pede assets DIFERENTES por viewport. O Lando serve textura
    // WebP no desktop e KTX2 no mobile; varrendo só em 1440 o espelho fica sem as de
    // mobile e o preloader trava no celular. Varre em vários e une as requisições.
    else if (a === "--viewports") o.viewports = argv[++i] || "";
  }
  return o;
}

function usage() {
  console.log(`mirror-site.mjs — 静态构建站全量资产镜像(1:1 忠实复刻)

  node scripts/mirror-site.mjs --url <URL> --out <dir> [--scroll-step 700] [--settle 2500] [--max-ms 90000]

适用: Astro / Vite SSG / Hugo / 任何把客户端运行时输出成可下载静态资产的站(含 WebGL/Canvas 重前端)。
不适用: 真·服务端渲染/数据驱动 SPA(需 network-capture.mjs 做 API 替身)。
配方与后续改写步骤(自托管字体/删追踪/服务) → references/static-mirror.md`);
}

// [PT-BR] Path de URL vem percent-encoded. Salvar com o `%2C` literal no nome cria um
// 404 silencioso: o servidor DECODIFICA o path antes de procurar no disco, então pede
// `...wdth,wght.woff2` e o arquivo em disco chama `...wdth%2Cwght.woff2`. Decodificar
// aqui alinha os dois. Depois sanear o que o Windows não aceita em nome de arquivo.
const PROIBIDO_NO_WINDOWS = /[<>:"|?*\x00-\x1f]/g;
function decodePath(p) {
  let d;
  try { d = decodeURIComponent(p); } catch { d = p; }
  return d.split("/").map((seg) => seg.replace(PROIBIDO_NO_WINDOWS, "_")).join("/");
}

// 同源资产 URL → 本地相对路径(去 query；目录结尾存 index.html)
function urlToLocalPath(u, origin) {
  let p = u.slice(origin.length);
  const q = p.indexOf("?");
  if (q >= 0) p = p.slice(0, q);
  if (p === "" || p.endsWith("/")) p += "index.html";
  return decodePath(p).replace(/^\/+/, "");
}

// [PT-BR] Asset de outro host vai para _cdn/<host>/<path>. O espelho é servido com
// site/ como raiz web, então a referência reescrita é root-absoluta (/_cdn/...) e
// funciona de qualquer profundidade, sem calcular caminho relativo por arquivo.
function cdnLocalPath(u) {
  const url = new URL(u);
  let p = url.pathname;
  if (p === "" || p.endsWith("/")) p += "index.html";
  return path.posix.join("_cdn", url.host, decodePath(p)).replace(/^\/+/, "");
}

const isBlocked = (host) => BLOCK_HOSTS.some((b) => host === b || host.endsWith("." + b));

const args = parseArgs(process.argv.slice(2));
if (args.help || !args.url || !args.out) {
  usage();
  process.exit(args.help ? 0 : 1);
}

const origin = new URL(args.url).origin;
const siteDir = path.join(path.resolve(args.out), "site");
fs.mkdirSync(siteDir, { recursive: true });

const responses = new Map(); // url -> {status, type, ct}
const pw = loadPlaywright();
const browser = await launchChromium(pw.chromium);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });

// [PT-BR] Uma varredura por viewport; as requisições de todas se somam no mesmo mapa.
// Formato: LARGURAxALTURA[@DPR] — o DPR é obrigatório para pegar srcset de retina: o
// Lando só pede `..._ln-home-horiz-3-p-800.webp` em tela 2x, e varrendo só em 1x a
// imagem fica quebrada no celular. deviceScaleFactor é opção de CONTEXTO no Playwright,
// então cada DPR precisa do seu contexto.
const viewports = args.viewports.split(",").map((v) => {
  const [tam, dpr] = v.trim().split("@");
  const [w, h] = tam.split("x").map((n) => parseInt(n, 10));
  return { width: w || 1440, height: h || 900, dpr: parseFloat(dpr || "1") };
});

for (const vp of viewports) {
  const sweepCtx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: vp.dpr,
  });
  const page = await sweepCtx.newPage();
  page.on("response", (resp) => {
    try {
      const h = resp.headers();
      responses.set(resp.url(), { status: resp.status(), type: resp.request().resourceType(), ct: h["content-type"] || "" });
    } catch {}
  });

  console.log(`▸ 加载 + 全程滚动捕获 @${vp.width}x${vp.height} dpr${vp.dpr}: ${args.url}`);
  const antes = responses.size;
  await page.goto(args.url, { waitUntil: "networkidle", timeout: args.maxMs }).catch((e) => console.warn("  goto:", e.message));
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y <= total; y += args.scrollStep) {
    await page.evaluate((yy) => window.scrollTo(0, yy), y);
    await page.waitForTimeout(180);
  }
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(args.settle);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(1200);
  console.log(`  +${responses.size - antes} requisições novas neste viewport`);
  await sweepCtx.close();
}

const all = [...responses.entries()].map(([url, m]) => ({ url, ...m }));
const isOwn = (u) => u.startsWith(origin + "/") || u === origin || u === origin + "/";
const ownUrls = all.filter((r) => isOwn(r.url));

// [PT-BR] Seleção: same-origin sempre; outros hosts só com --all-hosts ou --also-hosts,
// e nunca telemetria.
const extraUrls = all.filter((r) => {
  if (isOwn(r.url) || !/^https?:/i.test(r.url)) return false;
  let host;
  try { host = new URL(r.url).host; } catch { return false; }
  if (isBlocked(host)) return false;
  return args.allHosts || args.alsoHosts.some((h) => host === h || host.endsWith("." + h));
});

const MESH_EXT = /\.(glb|gltf|fbx|obj|ply|usdz|drc)(\?|$)/i;
const alvosBrutos = [
  ...ownUrls.map((r) => ({ ...r, rel: urlToLocalPath(r.url, origin) })),
  ...extraUrls.map((r) => ({ ...r, rel: cdnLocalPath(r.url) })),
];
const malhasPuladas = args.includeMeshes ? [] : alvosBrutos.filter((r) => MESH_EXT.test(r.url));
const targets = args.includeMeshes ? alvosBrutos : alvosBrutos.filter((r) => !MESH_EXT.test(r.url));

console.log(`▸ 捕获请求 ${all.length} 个；同源 ${ownUrls.length} 个 + 外部 ${extraUrls.length} 个，开始下载…`);
let ok = 0, fail = 0;
const failed = [];
const urlToLocal = new Map(); // url original → caminho local (para a reescrita)
for (const r of targets) {
  const dest = path.join(siteDir, r.rel);
  try {
    const resp = await ctx.request.get(r.url, { headers: { referer: args.referer || args.url } }); // 复用浏览器网络栈(cookie/TUN/代理一致)
    if (!resp.ok()) { fail++; failed.push(`HTTP${resp.status()} ${r.rel}`); continue; }
    const buf = await resp.body();
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    // O arquivo é salvo com o nome DECODIFICADO (o servidor decodifica o path antes de
    // procurar), mas a referência escrita no HTML/CSS/JS tem que voltar CODIFICADA:
    // nome com espaço vira `.../In-helm-2023-Las Vegas.webp` dentro de um atributo e o
    // espaço corta a URL. Foi isso que deixou a galeria de capacetes vazia.
    urlToLocal.set(r.url, encodeURI("/" + r.rel.replace(/\\/g, "/")));
    ok++;
  } catch (e) {
    fail++; failed.push(`${e.message} ${r.rel}`);
  }
}

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const p = path.join(dir, d.name);
  return d.isDirectory() ? walk(p) : [p];
});

// [PT-BR] Cauda longa do srcset. O navegador só pede a variante que aquele viewport+DPR
// escolheu, então varrer telas nunca fecha a conta: o Webflow declara `-p-500`, `-p-800`,
// `-p-1080`... e sempre falta uma, aparecendo como imagem quebrada só em certo tamanho.
// Aqui a gente lê as URLs DECLARADAS no HTML/CSS e baixa todas, em vez de esperar o
// navegador pedir.
let extras = 0;
{
  const declaradas = new Set();
  const RE_URL = /https?:\/\/[^\s"'()<>\\]+/g;
  for (const file of walk(siteDir)) {
    if (!/\.(html?|css)$/i.test(path.extname(file))) continue;
    let txt; try { txt = fs.readFileSync(file, "utf8"); } catch { continue; }
    for (const m of txt.match(RE_URL) || []) declaradas.add(m.replace(/[,;)]+$/, ""));
  }
  for (const u of declaradas) {
    if (urlToLocal.has(u) || isOwn(u)) continue;
    let host; try { host = new URL(u).host; } catch { continue; }
    if (isBlocked(host)) continue;
    if (!(args.allHosts || args.alsoHosts.some((h) => host === h || host.endsWith("." + h)))) continue;
    if (!args.includeMeshes && MESH_EXT.test(u)) continue;
    const rel = cdnLocalPath(u);
    const dest = path.join(siteDir, rel);
    const local = encodeURI("/" + rel.replace(/\\/g, "/")); // idem: referência codificada
    if (fs.existsSync(dest)) { urlToLocal.set(u, local); continue; }
    try {
      const resp = await ctx.request.get(u, { headers: { referer: args.referer || args.url } });
      if (!resp.ok()) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, await resp.body());
      urlToLocal.set(u, local);
      extras++;
    } catch { /* variante inexistente: seguir */ }
  }
  if (extras) console.log(`▸ +${extras} variante(s) declarada(s) em srcset/CSS que o navegador não chegou a pedir`);
}

// [PT-BR] Reescrita. Sem ela o espelho baixa tudo e mesmo assim carrega do CDN, então
// a cópia não é offline nem estável. Só toca arquivo de texto; binário fica intacto.
let rewritten = 0, hits = 0;
if (args.rewrite && extraUrls.length) {
  // Mais longo primeiro: evita que uma URL curta corte o prefixo de uma mais longa.
  const pares = [...urlToLocal.entries()].sort((a, b) => b[0].length - a[0].length);
  // Hosts que realmente baixamos: só esses podem virar prefixo local.
  const hostsEspelhados = [...new Set(extraUrls.map((r) => { try { return new URL(r.url).host; } catch { return null; } }).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  const textExt = new Set([".html", ".htm", ".css", ".js", ".mjs", ".json", ".svg", ".map"]);
  for (const file of walk(siteDir)) {
    if (!textExt.has(path.extname(file).toLowerCase())) continue;
    let txt;
    try { txt = fs.readFileSync(file, "utf8"); } catch { continue; }
    const antes = txt;
    for (const [url, local] of pares) {
      if (!txt.includes(url)) {
        // também tenta sem query e na forma protocol-relative
        const semQuery = url.split("?")[0];
        const protoRel = semQuery.replace(/^https?:/i, "");
        if (txt.includes(semQuery)) { txt = txt.split(semQuery).join(local); hits++; }
        else if (txt.includes(protoRel)) { txt = txt.split(protoRel).join(local); hits++; }
        continue;
      }
      txt = txt.split(url).join(local);
      hits++;
    }
    // [PT-BR] Passada por PREFIXO DE HOST. Reescrita por URL exata não pega URL montada
    // em runtime: o bundle do Lando guarda `https://lando.itsoffbrand.io/rive/` como
    // base e concatena o nome do arquivo depois. O sintoma foi cruel — o .riv da
    // transição ia buscar ao vivo, tomava 403 e o overlay verde ficava cobrindo o hero,
    // parecendo que o clone tinha perdido a seção inteira.
    for (const host of hostsEspelhados) {
      for (const pref of [`https://${host}`, `http://${host}`, `//${host}`]) {
        if (!txt.includes(pref)) continue;
        txt = txt.split(pref).join(`/_cdn/${host}`);
        hits++;
      }
    }
    // [PT-BR] SRI precisa cair junto com a reescrita. Webflow e afins põem
    // integrity="sha384-…" nas tags de CDN; apontando para arquivo local o navegador
    // ainda confere o hash e BLOQUEIA o recurso. O sintoma é traiçoeiro: o CSS não
    // aplica e a página estica (no Lando, scrollHeight foi de 13.577 para 124.550),
    // parecendo bug de layout em vez de recurso bloqueado.
    if (/\.html?$/i.test(file)) {
      txt = txt.replace(/\s+integrity=("|')[^"']*\1/gi, "")
               .replace(/\s+crossorigin=("|')?[^\s"'>]*\1?/gi, "");
    }
    if (txt !== antes) { fs.writeFileSync(file, txt); rewritten++; }
  }
}

// 第三方 + webfont 提示
const thirdHosts = [...new Set(all.filter((r) => !r.url.startsWith(origin)).map((r) => { try { return new URL(r.url).host; } catch { return r.url; } }))];
const webfontCss = all.map((r) => r.url).filter((u) => /use\.typekit\.net\/[a-z0-9]+\.css|fonts\.googleapis\.com\/css/i.test(u));
const outRoot = path.resolve(args.out);
fs.writeFileSync(path.join(outRoot, "mirror-manifest.json"), JSON.stringify(all, null, 2));
fs.writeFileSync(path.join(outRoot, "own-asset-urls.txt"), ownUrls.map((r) => urlToLocalPath(r.url, origin)).sort().join("\n") + "\n");
fs.writeFileSync(path.join(outRoot, "third-party.json"), JSON.stringify({ hosts: thirdHosts, webfont_css_to_selfhost: webfontCss }, null, 2));

console.log(`✅ 镜像完成: ${ok} 成功 / ${fail} 失败 → ${siteDir}`);
if (args.rewrite && extraUrls.length) console.log(`▸ reescrita: ${hits} referências em ${rewritten} arquivos → /_cdn/<host>/...`);
if (malhasPuladas.length) {
  console.log(`▸ ${malhasPuladas.length} malha(s) 3D do alvo NÃO copiada(s) (limite da skill; gerar a nossa na etapa 6):`);
  for (const m of malhasPuladas.slice(0, 8)) console.log(`   · ${m.rel}`);
  if (malhasPuladas.length > 8) console.log(`   · ... mais ${malhasPuladas.length - 8}`);
}
// [PT-BR] Gate: espelhar 1 arquivo de 125 requisições é o modo de falha silencioso
// deste script em alvo Webflow/Framer/Shopify. Avisar alto em vez de "✅".
if (all.length >= 20 && ok < all.length * 0.25) {
  console.warn(`⚠️ SÓ ${ok} de ${all.length} requisições foram espelhadas. Alvo provavelmente serve de CDN — rode de novo com --all-hosts.`);
}
if (failed.length) console.log("  ⚠️ 失败:\n   " + failed.slice(0, 20).join("\n   "));
console.log(`▸ 第三方 host: ${thirdHosts.join(", ") || "(无)"}`);
if (webfontCss.length) console.log(`▸ 需自托管的 webfont CSS(锁域名,见 static-mirror.md): \n   ${webfontCss.join("\n   ")}`);
console.log(`▸ 下一步: 自托管字体 + 改写 CSS @import + 删追踪 → node scripts/serve-clone.mjs --dir ${siteDir} --port 8124 (python3 -m http.server is HTTP/1.0 and loses the race on heavy mirrors)`);
await browser.close();
