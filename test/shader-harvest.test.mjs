#!/usr/bin/env node
// Checks do shader-harvest. Rodar: node scripts/shader-harvest.test.mjs
// Cobre a lógica que decide o sinal: colapsar permutação de #define, separar
// shader do engine de shader autoral, e ordenar o autoral primeiro.
import assert from "node:assert/strict";
import { normalizeGlsl, looksLikeStockShader, countInterface, groupShaders, resolvePrograms } from "../scripts/shader-harvest.mjs";

const results = [];

function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, message: error.message });
  }
}

const BODY = "void main(){ gl_FragColor = vec4(1.0); }";
const permA = `#version 300 es\n#define USE_MAP\nprecision highp float;\n${BODY}`;
const permB = `#version 300 es\n#define USE_MAP\n#define USE_NORMALMAP\nprecision mediump float;\n${BODY}`;
const other = "void main(){ gl_FragColor = vec4(0.0); }";
const threeish = `#define STANDARD\nvarying vec3 vViewPosition;\n${BODY}`;

const shader = (source, type = "fragment") => ({ source, type, stack: "x" });

check("normalizeGlsl colapsa permutações que só diferem em #define/precision", () => {
  assert.equal(normalizeGlsl(permA), normalizeGlsl(permB));
});

check("normalizeGlsl preserva diferença real de código", () => {
  assert.notEqual(normalizeGlsl(permA), normalizeGlsl(other));
});

check("normalizeGlsl remove comentário e colapsa espaço", () => {
  assert.equal(normalizeGlsl("// nota\nvoid  main(){}"), "void main(){}");
});

check("looksLikeStockShader separa engine de autoral", () => {
  assert.equal(looksLikeStockShader(threeish), true);
  assert.equal(looksLikeStockShader(permA), false);
});

// Regressão: na igloo.inc o maior shader "autoral" era SMAA, passe stock da lib
// `postprocessing`. Classificar isso como autoral manda alguém caçar o efeito do
// alvo dentro de código de terceiro.
check("looksLikeStockShader pega passe de lib de pós, não só three core", () => {
  assert.equal(looksLikeStockShader("uniform lowp sampler2D inputBuffer; void main(){}"), true);
  assert.equal(looksLikeStockShader("#define AREATEX_MAX_DISTANCE 20"), true);
});

// Regressão: GLSL minificado vem numa linha só, então regex ancorada em `^` conta 0
// sampler num shader que tem três. Foi o que me fez escolher o candidato errado.
check("countInterface conta declaração minificada na mesma linha", () => {
  const minified = "uniform lowp sampler2D areaTexture;uniform lowp sampler2D searchTexture;uniform vec2 texelSize;";
  assert.deepEqual(countInterface(minified), { samplers: 2, uniforms: 3 });
});

check("countInterface conta zero quando não há uniform", () => {
  assert.deepEqual(countInterface(BODY), { samplers: 0, uniforms: 0 });
});

check("groupShaders funde permutações num grupo só", () => {
  const groups = groupShaders([shader(permA), shader(permB)]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].permutations, 2);
});

check("groupShaders mantém shaders distintos separados", () => {
  const groups = groupShaders([shader(permA), shader(other)]);
  assert.equal(groups.length, 2);
});

check("groupShaders ordena autoral antes de stock", () => {
  const groups = groupShaders([shader(threeish), shader(other)]);
  assert.equal(groups[0].stock, false);
  assert.equal(groups[1].stock, true);
});

check("groupShaders desempata autoral pelo menos dependente (menos sampler)", () => {
  const comSampler = "uniform sampler2D tex;void main(){ gl_FragColor = vec4(2.0); }";
  const groups = groupShaders([shader(comSampler), shader(other)]);
  assert.equal(groups[0].samplers, 0);
  assert.equal(groups[1].samplers, 1);
});

check("groupShaders carrega os ids de todas as permutações", () => {
  const groups = groupShaders([{ ...shader(permA), id: 3 }, { ...shader(permB), id: 7 }]);
  assert.deepEqual(groups[0].ids, [3, 7]);
});

check("resolvePrograms traduz par de ids em par de arquivos", () => {
  const idToFile = new Map([[1, "a.vert"], [2, "b.frag"]]);
  const out = resolvePrograms([{ vertexId: 1, fragmentId: 2 }], idToFile);
  assert.deepEqual(out, [{ vertex: "a.vert", fragment: "b.frag", links: 1 }]);
});

check("resolvePrograms colapsa programas com o mesmo par e conta links", () => {
  const idToFile = new Map([[1, "a.vert"], [2, "b.frag"], [9, "a.vert"]]);
  const out = resolvePrograms(
    [{ vertexId: 1, fragmentId: 2 }, { vertexId: 9, fragmentId: 2 }], idToFile);
  assert.equal(out.length, 1);
  assert.equal(out[0].links, 2);
});

check("resolvePrograms marca null o lado ausente e descarta programa vazio", () => {
  const idToFile = new Map([[2, "b.frag"]]);
  const out = resolvePrograms(
    [{ vertexId: 99, fragmentId: 2 }, { vertexId: 98, fragmentId: 97 }], idToFile);
  assert.deepEqual(out, [{ vertex: null, fragment: "b.frag", links: 1 }]);
});

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"}  ${r.name}${r.ok ? "" : ` — ${r.message}`}`);
console.log(`\n${results.length - failed.length}/${results.length} checks passaram`);
if (failed.length) process.exit(1);
