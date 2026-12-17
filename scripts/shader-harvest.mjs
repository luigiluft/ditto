// shader-harvest — captura TODO shader GLSL que o alvo compila, direto da fonte.
// Fecha o buraco que produziu o erro do marbles-case: sem isto, "que algoritmo o
// WebGL roda?" é sempre GUESS. Com isto, é SOURCE — o texto exato do shader.
//
// Mecanismo: patch em WebGLRenderingContext/WebGL2RenderingContext .shaderSource
// aplicado ANTES do load (addInitScript). Todo GLSL que o site compilar passa por lá.
//
// Uso:  node shader-harvest.mjs --url <url> --out RECON --label original [--headed]
// Saída: <out>/shaders/<label>-<hash>.frag|.vert  +  <out>/<label>-shaders.json
//
// Gate de aceite (NÃO é "rodou sem erro"): alvo WebGL pesado tem que devolver
// uniqueBody >= 2 e pelo menos 1 fragment. Voltou 0 → o patch entrou tarde, a
// página não renderizou, ou não é WebGL. Não concluir nada nesse caso.
import { loadPlaywright, launchChromium } from "./lib/playwright-loader.mjs";
import { isMain, runMain } from "./lib/is-main.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const PREPROCESSOR = /^\s*#(define|extension|version|ifdef|ifndef|endif|else|if)\b.*$/gm;
const PRECISION = /^\s*precision\s+\w+\s+\w+\s*;\s*$/gm;

// Marcadores de shader que veio PRONTO de biblioteca — três núcleo ou passe stock de
// pós-processamento. Sem a segunda família, um passe SMAA da lib `postprocessing` é
// classificado como autoral e alguém vai caçar o efeito do alvo dentro de código de
// terceiro. (Erro real: na igloo.inc o maior "autoral" era SMAA.)
const STOCK_MARKERS = [
  // three.js core (chunks já expandidos)
  "vViewPosition", "RE_Direct", "PhysicalMaterial", "ReflectedLight",
  "#define STANDARD", "getDistanceAttenuation", "packNormalToRGBA",
  // lib `postprocessing` e passes clássicos
  "inputBuffer", "AREATEX_", "SEARCHTEX_", "MAX_SEARCH_STEPS", "SMAA",
  "FXAA_", "luminanceMaterial", "depthBuffer",
];

const sha1 = (s) => createHash("sha1").update(s).digest("hex");

// Colapsa as permutações do MESMO shader. O three.js recompila o mesmo corpo com
// blocos de #define diferentes por material; sem isto, 140 shaders viram 140
// arquivos quase idênticos e o sinal some no ruído.
export function normalizeGlsl(source) {
  return String(source)
    .replace(PREPROCESSOR, "")
    .replace(PRECISION, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function looksLikeStockShader(source) {
  return STOCK_MARKERS.some((m) => source.includes(m));
}

// GLSL vem minificado numa linha só, então regex ancorada em `^` conta errado.
// Sem âncora. (Erro real: `^uniform` reportou samplers=0 num shader com 3 samplers
// declarados na mesma linha, e isso me fez escolher o candidato errado pra teste.)
export function countInterface(source) {
  return {
    samplers: (source.match(/\buniform\s+\w*\s*sampler\w+\s+\w+/g) || []).length,
    uniforms: (source.match(/\buniform\s+/g) || []).length,
  };
}

// Agrupa por corpo normalizado. `uniqueBody` é o número que interessa no gate:
// é quantos shaders DISTINTOS o alvo tem, não quantas compilações ele fez.
export function groupShaders(shaders) {
  const byBody = new Map();
  for (const sh of shaders) {
    const bodyHash = sha1(normalizeGlsl(sh.source));
    if (!byBody.has(bodyHash)) byBody.set(bodyHash, []);
    byBody.get(bodyHash).push(sh);
  }
  const groups = [...byBody.entries()].map(([bodyHash, items]) => ({
    bodyHash: bodyHash.slice(0, 12),
    type: items[0].type,
    permutations: items.length,
    bytes: items[0].source.length,
    stock: looksLikeStockShader(items[0].source),
    ...countInterface(items[0].source),
    stackHint: items[0].stack,
    // ids de TODAS as permutações — é por eles que o pareamento acha o arquivo.
    ids: items.map((i) => i.id).filter((id) => id !== undefined),
    representative: items[0],
  }));
  // Autoral primeiro, e dentro disso o mais independente primeiro: quem tem menos
  // sampler é o mais fácil de replayar isolado no gate baseline-first.
  groups.sort((a, b) =>
    Number(a.stock) - Number(b.stock) || a.samplers - b.samplers || b.bytes - a.bytes);
  return groups;
}

// Traduz os pares (vertexId, fragmentId) capturados em pares de ARQUIVO, colapsando
// programas que usam o mesmo par. É isto que permite replay SOURCE puro de shader de
// mesh ou de ponto — sem o par, o vertex tem que ser inventado.
export function resolvePrograms(programRecords, idToFile) {
  const seen = new Map();
  for (const p of programRecords) {
    const vertex = idToFile.get(p.vertexId) || null;
    const fragment = idToFile.get(p.fragmentId) || null;
    if (!vertex && !fragment) continue;
    const key = `${vertex}|${fragment}`;
    const hit = seen.get(key);
    if (hit) { hit.links++; continue; }
    seen.set(key, { vertex, fragment, links: 1 });
  }
  return [...seen.values()];
}

// Roda dentro da página, antes de qualquer script do site.
function installProbe() {
  window.__DITTO_SHADERS__ = [];
  window.__DITTO_PROGRAMS__ = [];
  const typeOf = new WeakMap();     // shader -> "vertex" | "fragment"
  const idOf = new WeakMap();       // shader -> índice em __DITTO_SHADERS__
  const attached = new WeakMap();   // program -> [shader]
  const linked = new WeakMap();     // program -> índice em __DITTO_PROGRAMS__

  const patch = (proto, glVersion) => {
    if (!proto || proto.__dittoPatched) return;
    proto.__dittoPatched = true;

    const origCreate = proto.createShader;
    proto.createShader = function (type) {
      const shader = origCreate.call(this, type);
      if (shader) typeOf.set(shader, type === this.VERTEX_SHADER ? "vertex" : "fragment");
      return shader;
    };

    const origSource = proto.shaderSource;
    proto.shaderSource = function (shader, source) {
      try {
        const id = window.__DITTO_SHADERS__.length;
        idOf.set(shader, id);
        window.__DITTO_SHADERS__.push({
          id,
          glVersion,
          type: typeOf.get(shader) || "unknown",
          source: String(source),
          // Quem compilou. Separa shader do engine de shader autoral.
          stack: (new Error().stack || "").split("\n").slice(2, 5).map((l) => l.trim()).join(" | "),
        });
      } catch {
        // Nunca quebrar a página do alvo por causa da sonda.
      }
      return origSource.call(this, shader, source);
    };

    // Pareamento: sem saber qual vertex acompanha qual fragment, o replay de shader
    // de mesh ou de ponto exige inventar o vertex, e aí deixa de ser SOURCE puro.
    const origAttach = proto.attachShader;
    proto.attachShader = function (program, shader) {
      try {
        if (!attached.has(program)) attached.set(program, []);
        attached.get(program).push(shader);
      } catch {
        // idem
      }
      return origAttach.call(this, program, shader);
    };

    const origLink = proto.linkProgram;
    proto.linkProgram = function (program) {
      try {
        const shaders = attached.get(program) || [];
        const find = (t) => {
          const s = shaders.find((x) => typeOf.get(x) === t);
          const id = s === undefined ? undefined : idOf.get(s);
          return id === undefined ? null : id;
        };
        const record = { vertexId: find("vertex"), fragmentId: find("fragment") };
        // Relink do mesmo programa atualiza o registro em vez de duplicar.
        const at = linked.get(program);
        if (at === undefined) {
          linked.set(program, window.__DITTO_PROGRAMS__.length);
          window.__DITTO_PROGRAMS__.push(record);
        } else {
          window.__DITTO_PROGRAMS__[at] = record;
        }
      } catch {
        // idem
      }
      return origLink.call(this, program);
    };
  };

  patch(window.WebGLRenderingContext && window.WebGLRenderingContext.prototype, 1);
  patch(window.WebGL2RenderingContext && window.WebGL2RenderingContext.prototype, 2);
}

// Shader compila lazy. Rola a página inteira e espera a contagem ESTABILIZAR,
// em vez de dormir um tempo fixo e torcer.
async function drainCompilation(page, { steps, settleChecks, stepWait }) {
  const count = () => page.evaluate(() => window.__DITTO_SHADERS__?.length ?? 0);
  const total = await page.evaluate(() => Math.max(document.body.scrollHeight - window.innerHeight, 0));

  for (let i = 0; i <= steps; i++) {
    await page.evaluate((y) => window.scrollTo(0, y), Math.round((total / steps) * i));
    await page.waitForTimeout(stepWait);
  }

  let last = await count();
  for (let stable = 0; stable < settleChecks; stable++) {
    await page.waitForTimeout(stepWait);
    const now = await count();
    if (now !== last) { last = now; stable = -1; }
  }
  return last;
}

async function main() {
  const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
  const url = arg("url");
  const out = arg("out", "RECON");
  const label = arg("label", "site");
  const width = parseInt(arg("width", "1440"), 10);
  const steps = parseInt(arg("steps", "6"), 10);
  const headed = process.argv.includes("--headed");
  if (!url) { console.error("--url é obrigatório"); process.exit(1); }

  const dir = join(out, "shaders");
  mkdirSync(dir, { recursive: true });

  const chromium = loadPlaywright().chromium;
  const browser = headed
    ? await chromium.launch({ headless: false })
    : await launchChromium(chromium);
  const page = await browser.newPage({ viewport: { width, height: 900 } });

  await page.addInitScript(installProbe);

  // networkidle NUNCA resolve em alvo com analytics (lição paga no alvo Shopify).
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(3000); // deixa o chunk pesado (ex: App3D) baixar e montar

  const captured = await drainCompilation(page, { steps, settleChecks: 3, stepWait: 800 });
  const shaders = await page.evaluate(() => window.__DITTO_SHADERS__ || []);
  const programRecords = await page.evaluate(() => window.__DITTO_PROGRAMS__ || []);
  await browser.close();

  const groups = groupShaders(shaders);
  const idToFile = new Map();
  const index = groups.map((g) => {
    const fullHash = sha1(g.representative.source).slice(0, 12);
    const ext = g.type === "vertex" ? "vert" : "frag";
    const file = `${label}-${fullHash}.${ext}`;
    writeFileSync(join(dir, file), g.representative.source);
    for (const id of g.ids) idToFile.set(id, file);
    return {
      file, bodyHash: g.bodyHash, type: g.type, bytes: g.bytes,
      permutations: g.permutations, stock: g.stock,
      samplers: g.samplers, uniforms: g.uniforms, stackHint: g.stackHint,
    };
  });

  const programs = resolvePrograms(programRecords, idToFile);
  const paired = programs.filter((p) => p.vertex && p.fragment).length;

  const fragments = index.filter((g) => g.type === "fragment").length;
  const authored = index.filter((g) => !g.stock).length;
  const pass = index.length >= 2 && fragments >= 1;

  writeFileSync(join(out, `${label}-shaders.json`), JSON.stringify({
    url, label, captured, uniqueBody: index.length, fragments, authored, pass,
    programsLinked: programRecords.length, programsUnique: programs.length, paired,
    programs, shaders: index,
  }, null, 2));

  console.log(
    `shaders[${label}] captured=${captured} uniqueBody=${index.length} ` +
    `fragments=${fragments} authored=${authored} ` +
    `programas=${programs.length} pareados=${paired} gate=${pass ? "PASS" : "FAIL"}`,
  );
  if (programs.length && paired === 0) {
    console.warn("AVISO: nenhum programa com vertex E fragment — replay exigirá vertex inventado.");
  }
  if (!pass) console.error("FAIL: patch entrou tarde, página não renderizou, ou alvo não é WebGL.");
}

// Só executa quando chamado direto — permite importar os helpers no teste.
if (isMain(import.meta.url)) runMain("shader-harvest", main);
