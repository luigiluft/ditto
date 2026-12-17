#!/usr/bin/env node
// shader-harvest checks. Run: node test/shader-harvest.test.mjs
// Covers the logic that decides the signal: collapsing #define permutations, separating engine shaders from
// authored ones, and ordering authored shaders first.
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

check("normalizeGlsl collapses permutations that differ only in #define/precision", () => {
  assert.equal(normalizeGlsl(permA), normalizeGlsl(permB));
});

check("normalizeGlsl keeps real code differences", () => {
  assert.notEqual(normalizeGlsl(permA), normalizeGlsl(other));
});

check("normalizeGlsl strips comments and collapses whitespace", () => {
  assert.equal(normalizeGlsl("// note\nvoid  main(){}"), "void main(){}");
});

check("looksLikeStockShader separates engine from authored", () => {
  assert.equal(looksLikeStockShader(threeish), true);
  assert.equal(looksLikeStockShader(permA), false);
});

// Regression: on one production site the largest "authored" shader was SMAA, a stock pass of the `postprocessing`
// library. Calling it authored sends someone hunting for the target's effect inside third-party code.
check("looksLikeStockShader catches post-processing library passes, not only three core", () => {
  assert.equal(looksLikeStockShader("uniform lowp sampler2D inputBuffer; void main(){}"), true);
  assert.equal(looksLikeStockShader("#define AREATEX_MAX_DISTANCE 20"), true);
});

// Regression: minified GLSL arrives on one line, so a regex anchored on `^` counts 0 samplers in a shader that has
// three. That led to picking the wrong candidate.
check("countInterface counts minified declarations on the same line", () => {
  const minified = "uniform lowp sampler2D areaTexture;uniform lowp sampler2D searchTexture;uniform vec2 texelSize;";
  assert.deepEqual(countInterface(minified), { samplers: 2, uniforms: 3 });
});

check("countInterface counts zero when there is no uniform", () => {
  assert.deepEqual(countInterface(BODY), { samplers: 0, uniforms: 0 });
});

check("groupShaders merges permutations into one group", () => {
  const groups = groupShaders([shader(permA), shader(permB)]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].permutations, 2);
});

check("groupShaders keeps distinct shaders apart", () => {
  const groups = groupShaders([shader(permA), shader(other)]);
  assert.equal(groups.length, 2);
});

check("groupShaders orders authored before stock", () => {
  const groups = groupShaders([shader(threeish), shader(other)]);
  assert.equal(groups[0].stock, false);
  assert.equal(groups[1].stock, true);
});

check("groupShaders breaks ties among authored shaders by fewest samplers", () => {
  const withSampler = "uniform sampler2D tex;void main(){ gl_FragColor = vec4(2.0); }";
  const groups = groupShaders([shader(withSampler), shader(other)]);
  assert.equal(groups[0].samplers, 0);
  assert.equal(groups[1].samplers, 1);
});

check("groupShaders carries the ids of every permutation", () => {
  const groups = groupShaders([{ ...shader(permA), id: 3 }, { ...shader(permB), id: 7 }]);
  assert.deepEqual(groups[0].ids, [3, 7]);
});

check("resolvePrograms turns an id pair into a file pair", () => {
  const idToFile = new Map([[1, "a.vert"], [2, "b.frag"]]);
  const out = resolvePrograms([{ vertexId: 1, fragmentId: 2 }], idToFile);
  assert.deepEqual(out, [{ vertex: "a.vert", fragment: "b.frag", links: 1 }]);
});

check("resolvePrograms collapses programs with the same pair and counts links", () => {
  const idToFile = new Map([[1, "a.vert"], [2, "b.frag"], [9, "a.vert"]]);
  const out = resolvePrograms(
    [{ vertexId: 1, fragmentId: 2 }, { vertexId: 9, fragmentId: 2 }], idToFile);
  assert.equal(out.length, 1);
  assert.equal(out[0].links, 2);
});

check("resolvePrograms marks a missing side as null and drops empty programs", () => {
  const idToFile = new Map([[2, "b.frag"]]);
  const out = resolvePrograms(
    [{ vertexId: 99, fragmentId: 2 }, { vertexId: 98, fragmentId: 97 }], idToFile);
  assert.deepEqual(out, [{ vertex: null, fragment: "b.frag", links: 1 }]);
});

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"}  ${r.name}${r.ok ? "" : ` — ${r.message}`}`);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
