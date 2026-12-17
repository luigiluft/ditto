// scene-dump — despeja o grafo de cena do three.js do alvo: cada mesh, material com
// TODOS os parâmetros, luz e câmera. Converte magic number (transmission, ior,
// thickness, fov) de GUESS pra SOURCE.
//
// Mecanismo: o three.js consulta o global `__THREE_DEVTOOLS__` no construtor do
// WebGLRenderer e do Scene, e despacha um CustomEvent('observe') entregando a
// instância se ele existir. Definir esse global ANTES do load faz o alvo entregar a
// cena voluntariamente — funciona em bundle minificado, porque a checagem é pelo nome
// global e não por export.
//
// Uso:  node scene-dump.mjs --url <url> --out RECON --label original [--headed]
// Saída: <out>/<label>-scene.json
//
// Gate de aceite: `pass` exige >= 1 cena com >= 1 objeto. Em alvo de vidro/gelo,
// conferir também se apareceu material com `transmission` > 0.
//
// LIMITE: lê PARÂMETRO, nunca malha. A etapa 6 do SKILL (gerar asset 3D próprio via
// Higgsfield em vez de ripar) continua valendo igual.
import { loadPlaywright, launchChromium } from "./lib/playwright-loader.mjs";
import { isMain, runMain } from "./lib/is-main.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const MAX_OBJECTS = 2000; // teto por cena; truncamento é reportado, nunca silencioso

// Instalado antes de qualquer script do alvo.
function installDevtoolsHook() {
  const target = new EventTarget();
  window.__DITTO_THREE__ = { scenes: [], renderers: [] };
  target.addEventListener("observe", (event) => {
    const it = event.detail;
    if (!it) return;
    if (it.isScene) window.__DITTO_THREE__.scenes.push(it);
    else if (it.isWebGLRenderer) window.__DITTO_THREE__.renderers.push(it);
  });
  window.__THREE_DEVTOOLS__ = target;
}

// Roda no contexto da página: transforma objetos three vivos em JSON puro.
function serializeScenes(maxObjects) {
  const store = window.__DITTO_THREE__;
  if (!store) return { available: false };

  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? Number(v.toFixed(6)) : undefined);
  const vec = (v) => (v ? [num(v.x), num(v.y), num(v.z)] : undefined);

  const value = (v, key) => {
    if (v == null) return undefined;
    const t = typeof v;
    if (t === "number") return num(v);
    if (t === "boolean") return v;
    if (t === "string") return key === "uuid" ? undefined : v;
    if (v.isColor) return "#" + v.getHexString();
    if (v.isVector2 || v.isVector3) return vec(v);
    if (v.isTexture) {
      const img = v.image || {};
      return { texture: v.name || img.currentSrc || img.src || "(inline)", w: img.width, h: img.height };
    }
    return undefined;
  };

  // Object.keys NÃO enxerga accessor de protótipo, e o three define várias props de
  // material assim — sem esta lista, o dump reporta "sem transmission" num material
  // que tem transmission, que é justamente o número que se quer ler.
  const FORCED = [
    "transmission", "ior", "thickness", "dispersion", "attenuationDistance",
    "roughness", "metalness", "clearcoat", "clearcoatRoughness", "sheen",
    "iridescence", "specularIntensity", "envMapIntensity", "emissiveIntensity",
    "opacity", "transparent", "side", "depthWrite", "depthTest", "wireframe",
  ];

  const material = (m) => {
    const out = { type: m.type, name: m.name || "" };
    for (const k of Object.keys(m)) {
      const v = value(m[k], k);
      if (v !== undefined) out[k] = v;
    }
    for (const k of FORCED) {
      if (k in out) continue;
      const v = value(m[k], k);
      if (v !== undefined) out[k] = v;
    }
    // ShaderMaterial: os uniforms escalares SÃO os magic numbers do efeito.
    if (m.uniforms) {
      const u = {};
      for (const k of Object.keys(m.uniforms).slice(0, 80)) {
        const v = value(m.uniforms[k] && m.uniforms[k].value, k);
        if (v !== undefined) u[k] = v;
      }
      if (Object.keys(u).length) out.uniforms = u;
    }
    return out;
  };

  const geometry = (g) => ({
    type: g.type,
    vertices: g.attributes && g.attributes.position ? g.attributes.position.count : undefined,
    indexed: !!g.index,
    attributes: g.attributes ? Object.keys(g.attributes) : [],
  });

  const node = (o) => {
    const out = { type: o.type, name: o.name || "", visible: o.visible };
    const p = vec(o.position); if (p) out.position = p;
    const s = vec(o.scale); if (s) out.scale = s;
    if (o.isMesh || o.isPoints || o.isLine) {
      if (o.geometry) out.geometry = geometry(o.geometry);
      if (o.material) {
        out.material = Array.isArray(o.material) ? o.material.map(material) : material(o.material);
      }
    }
    if (o.isLight) { out.color = value(o.color); out.intensity = num(o.intensity); }
    if (o.isCamera) { out.fov = num(o.fov); out.near = num(o.near); out.far = num(o.far); }
    return out;
  };

  const scenes = store.scenes.map((scene) => {
    const objects = [];
    let total = 0;
    scene.traverse((o) => { total++; if (objects.length < maxObjects) objects.push(node(o)); });
    return { name: scene.name || "", total, truncated: total > objects.length, objects };
  });

  return {
    available: true,
    renderers: store.renderers.length,
    scenes,
  };
}

async function main() {
  const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
  const url = arg("url");
  const out = arg("out", "RECON");
  const label = arg("label", "site");
  const width = parseInt(arg("width", "1440"), 10);
  const headed = process.argv.includes("--headed");
  if (!url) { console.error("--url é obrigatório"); process.exit(1); }

  mkdirSync(out, { recursive: true });

  const chromium = loadPlaywright().chromium;
  const browser = headed
    ? await chromium.launch({ headless: false })
    : await launchChromium(chromium);
  const page = await browser.newPage({ viewport: { width, height: 900 } });

  await page.addInitScript(installDevtoolsHook);
  // networkidle nunca resolve em alvo com analytics.
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(4000); // chunk pesado baixa e monta a cena

  // Rolar dá chance de cenas criadas sob demanda aparecerem. A POSIÇÃO importa: cena de
  // uma seção específica só nasce quando ela entra na viewport, então dumpar sempre no
  // meio da página faz o dump "provar" que duas páginas são iguais sem nunca ter visto a
  // seção em disputa. `--scroll-frac` mira a seção; passos pequenos porque salto seco não
  // dispara IntersectionObserver.
  const frac = parseFloat(arg("scroll-frac", "0.5"));
  const alvo = await page.evaluate((f) => (document.documentElement.scrollHeight - innerHeight) * f, frac);
  for (let y = 0; y <= alvo; y += 400) {
    await page.evaluate((v) => window.scrollTo(0, v), y);
    await page.waitForTimeout(220);
  }
  await page.evaluate((v) => window.scrollTo(0, v), alvo);
  await page.waitForTimeout(parseInt(arg("dwell", "6000"), 10));

  const dump = await page.evaluate(serializeScenes, MAX_OBJECTS);
  await browser.close();

  if (!dump.available) {
    console.error("FAIL: sonda não instalou.");
    process.exit(1);
  }

  const objects = dump.scenes.reduce((n, s) => n + s.objects.length, 0);
  const truncated = dump.scenes.filter((s) => s.truncated).length;
  const materials = dump.scenes.flatMap((s) => s.objects.flatMap((o) =>
    o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []));
  const transmissive = materials.filter((m) => typeof m.transmission === "number" && m.transmission > 0).length;
  const pass = dump.scenes.length > 0 && objects > 0;

  writeFileSync(join(out, `${label}-scene.json`), JSON.stringify({
    url, label, pass, renderers: dump.renderers,
    sceneCount: dump.scenes.length, objects, materials: materials.length, transmissive,
    scenes: dump.scenes,
  }, null, 2));

  console.log(
    `scene[${label}] scenes=${dump.scenes.length} renderers=${dump.renderers} ` +
    `objects=${objects} materials=${materials.length} transmissive=${transmissive} ` +
    `gate=${pass ? "PASS" : "FAIL"}`,
  );
  if (truncated) console.warn(`AVISO: ${truncated} cena(s) truncada(s) em ${MAX_OBJECTS} objetos.`);
  if (!pass) console.error("FAIL: nenhuma cena three.js observada — alvo não é three.js, ou o global foi definido tarde.");
}

if (isMain(import.meta.url)) runMain("scene-dump", main);
