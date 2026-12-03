import test from "node:test";
import assert from "node:assert/strict";

import { clonePolyMeshData } from "../src/engine/model3d/Model3DEngine.ts";
import { convertNodeCuboidToMesh } from "../src/engine/model3d/meshOps.ts";
import {
  collapseDecimate,
  evaluateModifierStack,
  simpleDeformVertices,
} from "../src/engine/model3d/modifiers.ts";
import { createModifier, sanitizeModifiers } from "../src/engine/model3d/modifierTypes.ts";
import type {
  DecimateModifier,
  MirrorModifier,
  ScrewModifier,
  SimpleDeformModifier,
} from "../src/engine/model3d/modifierTypes.ts";
import { createPrimitiveNode } from "../src/engine/model3d/primitives.ts";
import { deserializeModel3DScene, serializeModel3DScene } from "../src/engine/model3d/serialization.ts";
import {
  applySymmetry,
  buildSymmetryMap,
  buildSymmetryMaps,
  symmetryMasks,
} from "../src/engine/model3d/symmetry.ts";
import type { PolyFace, PolyMeshData, Vec2, Vec3 } from "../src/engine/model3d/types.ts";
import {
  activeSeamKeys,
  cubeProjectUnwrap,
  faceGroupUvBounds,
  followActiveQuads,
  islandTexelDensity,
  markSeams,
  normalizeTexelDensity,
  packUvIslands,
  projectFromViewUnwrap,
  seamEdgesFromSelection,
  seamKey,
  seamUnwrap,
  smartUvUnwrap,
  snapUvsToPixels,
  uvIslandFaceIds,
  uvIslands,
  weldUvs,
} from "../src/engine/model3d/uvUnwrap.ts";
import { createEmptyModel3DSceneSnapshot } from "../src/engine/model3d/serialization.ts";

const CTX = { texW: 64, texH: 64, paddingPx: 1 };

function primMesh(kind: "cuboid" | "cylinder" | "uvSphere", size = 16): PolyMeshData {
  const node = convertNodeCuboidToMesh(createPrimitiveNode(kind, { id: kind, sizePx: [size, size, size] }));
  return node.mesh!;
}

function cube(): PolyMeshData {
  return primMesh("cuboid", 8);
}

function resetUvs(mesh: PolyMeshData): void {
  for (const f of mesh.faces) f.uvs = f.verts.map((): Vec2 => [0, 0]);
}

/** Bounding rectangles of the UV islands (by current UVs). */
function islandRects(mesh: PolyMeshData): Array<{ minU: number; minV: number; maxU: number; maxV: number }> {
  return uvIslands(mesh).map((faces) => faceGroupUvBounds(faces));
}

function rectsDisjoint(rects: ReturnType<typeof islandRects>): boolean {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i];
      const b = rects[j];
      const overlap = a.minU < b.maxU && b.minU < a.maxU && a.minV < b.maxV && b.minV < a.maxV;
      if (overlap) return false;
    }
  }
  return true;
}

function assertInTexture(mesh: PolyMeshData, w = CTX.texW, h = CTX.texH): void {
  for (const f of mesh.faces) {
    for (const [u, v] of f.uvs) {
      assert.ok(u >= -1e-9 && u <= w + 1e-9, `u ${u} outside [0,${w}]`);
      assert.ok(v >= -1e-9 && v <= h + 1e-9, `v ${v} outside [0,${h}]`);
    }
  }
}

/** A strip of quads bent along an arc in the XY plane. */
function arcStrip(segments: number): PolyMeshData {
  const vertices: Vec3[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 0.8;
    vertices.push([Math.cos(a) * 10, Math.sin(a) * 10, 0]);
    vertices.push([Math.cos(a) * 14, Math.sin(a) * 14, 0]);
  }
  const faces: PolyFace[] = [];
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    faces.push({
      id: `q${i}`,
      verts: [a, a + 2, a + 3, a + 1],
      uvs: [[5, 5], [6, 5], [6, 6], [5, 6]],
      materialId: "m",
    });
  }
  return { vertices, faces };
}

// ---------------------------------------------------------------------------
// projections
// ---------------------------------------------------------------------------

test("cube projection: six islands, UVs inside the texture, islands do not overlap", () => {
  const mesh = cube();
  resetUvs(mesh);
  const res = cubeProjectUnwrap(mesh, null, CTX);
  assert.equal(res.islandCount, 6);
  assert.equal(res.overflow, 0);
  assertInTexture(mesh);
  const rects = islandRects(mesh);
  assert.equal(rects.length, 6);
  assert.ok(rectsDisjoint(rects));
  // A side face keeps its true size: 8 px at 1 texel per px.
  const f = mesh.faces[0];
  const w = Math.max(...f.uvs.map((u) => u[0])) - Math.min(...f.uvs.map((u) => u[0]));
  assert.ok(Math.abs(w - 8) < 1e-6);
});

test("smart uv project splits a cube at 66 degrees and keeps a cylinder side together", () => {
  const c = cube();
  resetUvs(c);
  assert.equal(smartUvUnwrap(c, null, 66, CTX).islandCount, 6);
  assertInTexture(c);
  assert.ok(rectsDisjoint(islandRects(c)));

  const cyl = primMesh("cylinder", 16);
  resetUvs(cyl);
  const res = smartUvUnwrap(cyl, null, 66, { texW: 128, texH: 128, paddingPx: 2 });
  assert.ok(res.islandCount >= 3 && res.islandCount <= cyl.faces.length, `islands ${res.islandCount}`);
  assertInTexture(cyl, 128, 128);
  assert.ok(rectsDisjoint(islandRects(cyl)));
});

test("smart uv shrinks islands uniformly when the texture is too small", () => {
  const mesh = primMesh("cuboid", 40);
  resetUvs(mesh);
  const res = smartUvUnwrap(mesh, null, 66, { texW: 32, texH: 32, paddingPx: 1 });
  assert.equal(res.overflow, 0);
  assert.ok(res.packScale < 1);
  assertInTexture(mesh, 32, 32);
  assert.ok(rectsDisjoint(islandRects(mesh)));
});

test("unwrap only touches the requested faces", () => {
  const mesh = cube();
  resetUvs(mesh);
  const keep = mesh.faces[0].id;
  const res = cubeProjectUnwrap(mesh, new Set(mesh.faces.slice(1).map((f) => f.id)), CTX);
  assert.equal(res.faceCount, 5);
  assert.deepEqual(mesh.faces.find((f) => f.id === keep)!.uvs, [[0, 0], [0, 0], [0, 0], [0, 0]]);
});

test("project from view maps the view plane 1:1", () => {
  const mesh: PolyMeshData = {
    vertices: [[0, 0, 0], [10, 0, 0], [10, 6, 0], [0, 6, 0]],
    faces: [{ id: "f", verts: [0, 1, 2, 3], uvs: [[0, 0], [0, 0], [0, 0], [0, 0]], materialId: "m" }],
  };
  const res = projectFromViewUnwrap(mesh, null, [1, 0, 0], [0, 1, 0], CTX);
  assert.equal(res.islandCount, 1);
  const uv = mesh.faces[0].uvs;
  assert.ok(Math.abs(uv[1][0] - uv[0][0] - 10) < 1e-9);
  assert.ok(Math.abs(uv[0][1] - uv[3][1] - 6) < 1e-9); // +Y is up on screen = smaller py
  assertInTexture(mesh);
});

// ---------------------------------------------------------------------------
// seams + LSCM
// ---------------------------------------------------------------------------

test("mark / clear seams, stale seams are ignored, selection to edges", () => {
  const mesh = cube();
  const e = mesh.faces[0];
  const edge: [number, number] = [e.verts[0], e.verts[1]];
  assert.equal(markSeams(mesh, [edge], true), 1);
  assert.equal(markSeams(mesh, [edge], true), 0);
  assert.ok(activeSeamKeys(mesh).has(seamKey(edge[0], edge[1])));
  assert.equal(markSeams(mesh, [edge], false), 1);
  assert.equal(mesh.seams, undefined);
  mesh.seams = [[0, 999]];
  assert.equal(activeSeamKeys(mesh).size, 0);
  // face selection marks the region boundary only
  const boundary = seamEdgesFromSelection(mesh, "face", { vertices: [], edges: [], faces: [mesh.faces[0].id] });
  assert.equal(boundary.length, 4);
});

test("seams survive clone and save / load", () => {
  const mesh = cube();
  markSeams(mesh, [[mesh.faces[0].verts[0], mesh.faces[0].verts[1]]], true);
  assert.equal(clonePolyMeshData(mesh).seams?.length, 1);
  const node = { ...createPrimitiveNode("cuboid", { id: "n" }), kind: "mesh" as const, cuboid: undefined, mesh };
  const snap = { ...createEmptyModel3DSceneSnapshot(), nodes: [node] };
  const back = deserializeModel3DScene(JSON.parse(JSON.stringify(serializeModel3DScene(snap))));
  assert.deepEqual(back.nodes[0].mesh?.seams, mesh.seams);
  // old files have no seams field
  const old = deserializeModel3DScene(JSON.parse(JSON.stringify(serializeModel3DScene({ ...snap, nodes: [{ ...node, mesh: cube() }] }))));
  assert.equal(old.nodes[0].mesh?.seams, undefined);
});

test("seam unwrap splits islands at seams and packs them without overlap", () => {
  const mesh = cube();
  resetUvs(mesh);
  // No seams: the cube is one island (LSCM of a closed surface is degenerate but must stay finite).
  const one = clonePolyMeshData(mesh);
  assert.equal(seamUnwrap(one, null, CTX).islandCount, 1);
  for (const f of one.faces) for (const [u, v] of f.uvs) assert.ok(Number.isFinite(u) && Number.isFinite(v));

  // Every edge a seam: six islands.
  const all = clonePolyMeshData(mesh);
  const edges: Array<[number, number]> = [];
  for (const f of all.faces) for (let i = 0; i < 4; i++) edges.push([f.verts[i], f.verts[(i + 1) % 4]]);
  markSeams(all, edges, true);
  const res = seamUnwrap(all, null, CTX);
  assert.equal(res.islandCount, 6);
  assertInTexture(all);
  assert.ok(rectsDisjoint(islandRects(all)));
});

test("seam unwrap flattens a flat grid conformally (edge lengths preserved)", () => {
  const vertices: Vec3[] = [];
  const n = 4;
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) vertices.push([x * 3, 0, y * 3]);
  const faces: PolyFace[] = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x;
      faces.push({ id: `g${x}_${y}`, verts: [a, a + 1, a + n + 2, a + n + 1], uvs: [[0, 0], [0, 0], [0, 0], [0, 0]], materialId: "m" });
    }
  }
  const mesh: PolyMeshData = { vertices, faces };
  seamUnwrap(mesh, null, { texW: 64, texH: 64, paddingPx: 1 });
  for (const f of mesh.faces) {
    const side = Math.hypot(f.uvs[1][0] - f.uvs[0][0], f.uvs[1][1] - f.uvs[0][1]);
    assert.ok(Math.abs(side - 3) < 0.05, `side ${side}`);
  }
  assertInTexture(mesh);
});

// ---------------------------------------------------------------------------
// follow active quads
// ---------------------------------------------------------------------------

test("follow active quads straightens a curved strip into an axis-aligned grid", () => {
  const mesh = arcStrip(6);
  const res = followActiveQuads(mesh, null, "q0", { texW: 64, texH: 64 });
  assert.equal(res.placed, 6);
  assert.equal(res.skipped, 0);
  for (const f of mesh.faces) {
    const [a, b, c, d] = f.uvs;
    // every quad is an axis-aligned rectangle
    assert.equal(a[1], b[1]);
    assert.equal(c[1], d[1]);
    assert.equal(a[0], d[0]);
    assert.equal(b[0], c[0]);
    // whole pixels
    for (const [u, v] of f.uvs) assert.ok(Number.isInteger(u) && Number.isInteger(v));
  }
  // Height (strip width) is 4 px for every quad; widths follow the arc segment lengths.
  for (const f of mesh.faces) assert.equal(Math.abs(f.uvs[3][1] - f.uvs[0][1]), 4);
  // Neighbours share their edge in UV (continuous rows).
  for (let i = 0; i + 1 < mesh.faces.length; i++) {
    const p = mesh.faces[i].uvs;
    const q = mesh.faces[i + 1].uvs;
    const xs = new Set([p[0][0], p[1][0], q[0][0], q[1][0]]);
    assert.ok(xs.size <= 3);
  }
  assertInTexture(mesh);
});

test("follow active quads skips triangles and unreachable faces", () => {
  const mesh = arcStrip(3);
  mesh.faces.push({ id: "t", verts: [0, 1, 3], uvs: [[0, 0], [0, 0], [0, 0]], materialId: "m" });
  const res = followActiveQuads(mesh, null, "q0", { texW: 64, texH: 64 });
  assert.equal(res.placed, 3);
  assert.equal(res.skipped, 1);
});

// ---------------------------------------------------------------------------
// texel density, snapping, weld, island select
// ---------------------------------------------------------------------------

test("normalize texel density makes every island match pixelsPerUnit", () => {
  const mesh = cube();
  resetUvs(mesh);
  smartUvUnwrap(mesh, null, 66, CTX);
  // Scale two islands unevenly first.
  const isl = uvIslands(mesh);
  for (const f of isl[0]) f.uvs = f.uvs.map(([u, v]): Vec2 => [u * 0.5, v * 0.5]);
  for (const f of isl[1]) f.uvs = f.uvs.map(([u, v]): Vec2 => [u * 1.5, v * 1.5]);
  const ppu = 16;
  const changed = normalizeTexelDensity(mesh, null, { pixelsPerUnit: ppu });
  assert.ok(changed >= 2);
  for (const faces of uvIslands(mesh)) {
    // texels per world unit = texels per vertex-px * ppu = ppu
    const perWorld = islandTexelDensity(mesh, faces) * ppu;
    assert.ok(Math.abs(perWorld - ppu) < 1e-6, `${perWorld} vs ${ppu}`);
  }
  // A different target density is honoured, and node scale counts.
  normalizeTexelDensity(mesh, null, { pixelsPerUnit: ppu, texelsPerWorldUnit: 32, scale: [2, 2, 2] });
  for (const faces of uvIslands(mesh)) {
    assert.ok(Math.abs(islandTexelDensity(mesh, faces, [2, 2, 2]) * ppu - 32) < 1e-6);
  }
});

test("repacking after a density change keeps islands apart and never shrinks when told not to", () => {
  const mesh = cube();
  resetUvs(mesh);
  smartUvUnwrap(mesh, null, 66, CTX);
  normalizeTexelDensity(mesh, null, { pixelsPerUnit: 16, texelsPerWorldUnit: 24 });
  const before = islandTexelDensity(mesh, uvIslands(mesh)[0]);
  const pack = packUvIslands(mesh, null, { texW: 64, texH: 64, paddingPx: 1, allowShrink: false });
  assert.equal(pack.scale, 1);
  assert.equal(pack.overflow, 0);
  assert.ok(rectsDisjoint(islandRects(mesh)));
  assert.ok(Math.abs(islandTexelDensity(mesh, uvIslands(mesh)[0]) - before) < 1e-9);
});

test("snap uvs to pixels", () => {
  const mesh = cube();
  mesh.faces[0].uvs = [[0.4, 0.6], [3.49, 2.5], [5.51, 7.2], [-0.2, 9.9]];
  const n = snapUvsToPixels(mesh, new Set([mesh.faces[0].id]));
  assert.ok(n >= 3);
  assert.deepEqual(mesh.faces[0].uvs, [[0, 1], [3, 3], [6, 7], [0, 10]]);
  assert.equal(snapUvsToPixels(mesh, new Set([mesh.faces[0].id])), 0);
});

test("uv islands follow matching uvs; select island and weld", () => {
  const mesh = arcStrip(4);
  followActiveQuads(mesh, null, "q0", { texW: 64, texH: 64 });
  assert.equal(uvIslands(mesh).length, 1);
  assert.equal(uvIslandFaceIds(mesh, "q2").length, 4);
  // Tear the strip between q1 and q2.
  for (const f of mesh.faces.slice(2)) f.uvs = f.uvs.map(([u, v]): Vec2 => [u + 20, v]);
  assert.equal(uvIslands(mesh).length, 2);
  assert.deepEqual(uvIslandFaceIds(mesh, "q0").sort(), ["q0", "q1"]);
  // Weld the whole strip: shared vertices collapse to their average, closing the tear.
  const moved = weldUvs(mesh, null);
  assert.ok(moved > 0);
  assert.equal(uvIslands(mesh).length, 1);
  // Welding only a single face does nothing.
  assert.equal(weldUvs(mesh, new Set(["q0"])), 0);
});

// ---------------------------------------------------------------------------
// modifiers
// ---------------------------------------------------------------------------

const deform = (over: Partial<SimpleDeformModifier>): SimpleDeformModifier => ({
  ...(createModifier("simpleDeform") as SimpleDeformModifier),
  ...over,
});

test("simple deform bend moves a known point along the arc", () => {
  // A bar along Y from 0 to 10, bend 90 degrees toward +X: R = L / theta = 10 / (pi/2).
  const verts: Vec3[] = [[0, 0, 0], [0, 10, 0], [0, 5, 0]];
  const out = simpleDeformVertices(verts, deform({ mode: "bend", axis: "y", angleDeg: 90 }), [0, 0, 0]);
  const R = 10 / (Math.PI / 2);
  assert.ok(Math.abs(out[0][0]) < 1e-9 && Math.abs(out[0][1]) < 1e-9);
  assert.ok(Math.abs(out[1][1] - R) < 1e-9, `y ${out[1][1]}`); // R sin(90) = R
  assert.ok(Math.abs(out[1][0] - R) < 1e-9, `x ${out[1][0]}`); // R - R cos(90) = R
  // midpoint at 45 degrees
  assert.ok(Math.abs(out[2][1] - R * Math.sin(Math.PI / 4)) < 1e-9);
  assert.ok(Math.abs(out[2][0] - R * (1 - Math.cos(Math.PI / 4))) < 1e-9);
  // zero angle is the identity
  const same = simpleDeformVertices(verts, deform({ mode: "bend", angleDeg: 0 }), [0, 0, 0]);
  assert.deepEqual(same, verts);
});

test("simple deform taper and twist", () => {
  const verts: Vec3[] = [[2, 0, 0], [2, 10, 0], [2, 5, 0]];
  const t = simpleDeformVertices(verts, deform({ mode: "taper", axis: "y", factor: -0.5 }), [0, 0, 0]);
  assert.ok(Math.abs(t[0][0] - 2) < 1e-9); // bottom untouched
  assert.ok(Math.abs(t[1][0] - 1) < 1e-9); // top scaled by 0.5
  assert.ok(Math.abs(t[2][0] - 1.5) < 1e-9);
  const w = simpleDeformVertices(verts, deform({ mode: "twist", axis: "y", angleDeg: 90 }), [0, 0, 0]);
  assert.ok(Math.abs(w[0][0] - 2) < 1e-9 && Math.abs(w[0][2]) < 1e-9);
  assert.ok(Math.abs(w[1][0]) < 1e-9 && Math.abs(Math.abs(w[1][2]) - 2) < 1e-9);
  assert.equal(w[1][1], 10); // height unchanged
});

function triFan(n: number): PolyMeshData {
  // A flat n x n grid of triangles (two per cell).
  const vertices: Vec3[] = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) vertices.push([x, 0, y]);
  const faces: PolyFace[] = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x;
      const b = a + 1;
      const c = a + n + 2;
      const d = a + n + 1;
      faces.push({ id: `a${x}_${y}`, verts: [a, d, c], uvs: [[0, 0], [0, 1], [1, 1]], materialId: "m" });
      faces.push({ id: `b${x}_${y}`, verts: [a, c, b], uvs: [[0, 0], [1, 1], [1, 0]], materialId: "m" });
    }
  }
  return { vertices, faces };
}

const sizesOk = (m: PolyMeshData): boolean => m.faces.every((f) => f.verts.length === 3 || f.verts.length === 4);

test("decimate planar merges coplanar triangles into quads", () => {
  const mesh = triFan(4);
  const mod = { ...(createModifier("decimate") as DecimateModifier), mode: "planar" as const, angleDeg: 5 };
  const out = evaluateModifierStack(mesh, [mod], { context: "export" });
  assert.equal(mesh.faces.length, 32);
  assert.ok(out.faces.length < 32);
  assert.equal(out.faces.length, 16); // every cell becomes a quad
  assert.ok(out.faces.every((f) => f.verts.length === 4));
});

test("decimate collapse reaches about the ratio and stays tri / quad", () => {
  const mesh = triFan(8); // 128 tris
  const mod = { ...(createModifier("decimate") as DecimateModifier), mode: "collapse" as const, ratio: 0.5 };
  const out = evaluateModifierStack(mesh, [mod], { context: "export" });
  assert.ok(out.faces.length <= 80 && out.faces.length >= 40, `faces ${out.faces.length}`);
  assert.ok(sizesOk(out));
  for (const f of out.faces) for (const v of f.verts) assert.ok(v >= 0 && v < out.vertices.length);
  assert.equal(collapseDecimate(mesh, 1).faces.length, 128);
  const tiny = collapseDecimate(cube(), 0.01);
  assert.ok(tiny.faces.length >= 1 && sizesOk(tiny));
});

test("screw sweeps a wire profile: step count, full turn closes, helix rises", () => {
  const profile: PolyMeshData = { vertices: [[4, 0, 0], [4, 6, 0]], faces: [], edges: [[0, 1]] };
  const screw = (over: Partial<ScrewModifier>): ScrewModifier => ({
    ...(createModifier("screw") as ScrewModifier),
    ...over,
  });
  const ring = evaluateModifierStack(profile, [screw({ steps: 8, angleDeg: 360, screwPx: 0 })], { context: "export" });
  assert.equal(ring.faces.length, 8);
  assert.equal(ring.vertices.length, 16); // closed: 8 rings of 2 vertices
  assert.ok(sizesOk(ring));
  const open = evaluateModifierStack(profile, [screw({ steps: 6, angleDeg: 180 })], { context: "export" });
  assert.equal(open.faces.length, 6);
  assert.equal(open.vertices.length, 14); // 7 rings
  const helix = evaluateModifierStack(profile, [screw({ steps: 12, angleDeg: 360, screwPx: 12 })], { context: "export" });
  assert.equal(helix.faces.length, 12);
  assert.equal(helix.vertices.length, 26); // not closed: 13 rings
  const top = Math.max(...helix.vertices.map((v) => v[1]));
  assert.ok(Math.abs(top - 18) < 1e-3, `top ${top}`); // 6 profile height + 12 rise
  // axis x sweeps around X
  const ax = evaluateModifierStack(profile, [screw({ axis: "x", steps: 4, angleDeg: 90 })], { context: "export" });
  assert.equal(ax.faces.length, 4);
});

test("new modifiers sanitize, clamp and keep defaults for old data", () => {
  const list = sanitizeModifiers([
    { type: "simpleDeform", mode: "twist", axis: "z", angleDeg: 9999, factor: "x" },
    { type: "decimate", mode: "planar", ratio: -3, angleDeg: 500 },
    { type: "screw", steps: 9999, angleDeg: 90, axis: "q" },
    { type: "mirror", axes: { x: true } },
  ]);
  assert.equal(list.length, 4);
  const [sd, dec, sc, mir] = list;
  assert.equal(sd.type === "simpleDeform" && sd.mode, "twist");
  assert.equal(sd.type === "simpleDeform" && sd.angleDeg, 720);
  assert.equal(sd.type === "simpleDeform" && sd.factor, 0.5);
  assert.equal(dec.type === "decimate" && dec.ratio, 0.01);
  assert.equal(dec.type === "decimate" && dec.angleDeg, 90);
  assert.equal(sc.type === "screw" && sc.steps, 64);
  assert.equal(sc.type === "screw" && sc.axis, "y");
  assert.ok(mir.type === "mirror" && mir.flipU === false && mir.flipV === false && mir.offsetU === 0);
});

test("mirror modifier UV options flip and offset the mirrored copy only", () => {
  const mesh: PolyMeshData = {
    vertices: [[1, 0, 0], [3, 0, 0], [3, 2, 0], [1, 2, 0]],
    faces: [{ id: "f", verts: [0, 1, 2, 3], uvs: [[10, 20], [14, 20], [14, 24], [10, 24]], materialId: "m" }],
  };
  const mir = (over: Partial<MirrorModifier>): MirrorModifier => ({
    ...(createModifier("mirror") as MirrorModifier),
    ...over,
  });
  const plain = evaluateModifierStack(mesh, [mir({})], { context: "export" });
  assert.equal(plain.faces.length, 2);
  const copyUv = (m: PolyMeshData): Vec2[] => m.faces[1].uvs;
  const base = copyUv(plain);
  const flipped = copyUv(evaluateModifierStack(mesh, [mir({ flipU: true })], { context: "export" }));
  base.forEach((uv, i) => {
    assert.equal(flipped[i][0], 10 + 14 - uv[0]);
    assert.equal(flipped[i][1], uv[1]);
  });
  const flipV = copyUv(evaluateModifierStack(mesh, [mir({ flipV: true })], { context: "export" }));
  base.forEach((uv, i) => assert.equal(flipV[i][1], 20 + 24 - uv[1]));
  const off = copyUv(evaluateModifierStack(mesh, [mir({ offsetU: 32 })], { context: "export" }));
  base.forEach((uv, i) => assert.equal(off[i][0], uv[0] + 32));
  const out = evaluateModifierStack(mesh, [mir({ flipU: true, offsetU: 32 })], { context: "export" });
  assert.deepEqual(out.faces[0].uvs, [[10, 20], [14, 20], [14, 24], [10, 24]]); // the source half is untouched
});

// ---------------------------------------------------------------------------
// symmetry
// ---------------------------------------------------------------------------

test("symmetry counterparts are found by position within epsilon", () => {
  const verts: Vec3[] = [[2, 1, 0], [-2, 1, 0], [0, 5, 0], [3, 3, 3], [-3.02, 3, 3], [-9, 0, 0]];
  const map = buildSymmetryMap(verts, [true, false, false], [0, 0, 0], 0.01);
  assert.equal(map.counterpart[0], 1);
  assert.equal(map.counterpart[1], 0);
  assert.equal(map.counterpart[2], -1); // on the plane
  assert.equal(map.counterpart[3], -1); // 0.02 px off is outside epsilon 0.01
  assert.equal(map.counterpart[5], -1); // no partner
  const loose = buildSymmetryMap(verts, [true, false, false], [0, 0, 0], 0.05);
  assert.equal(loose.counterpart[3], 4);
  assert.equal(loose.counterpart[4], 3);
  // plane through the pivot
  const shifted = buildSymmetryMap([[11, 0, 0], [9, 0, 0]], [true, false, false], [10, 0, 0]);
  assert.equal(shifted.counterpart[0], 1);
  assert.equal(symmetryMasks({ x: true, y: true, z: false }).length, 3);
});

test("symmetry drags the mirrored vertices along", () => {
  const base: Vec3[] = [[2, 1, 0], [-2, 1, 0], [0, 4, 0]];
  const maps = buildSymmetryMaps(base, { x: true, y: false, z: false }, [0, 0, 0]);
  const next: Vec3[] = base.map((v): Vec3 => [v[0], v[1], v[2]]);
  next[0] = [3, 2, 1]; // only the +X vertex was grabbed
  applySymmetry(base, next, maps, [0, 0, 0]);
  assert.deepEqual(next[1], [-3, 2, 1]);
  assert.deepEqual(next[2], [0, 4, 0]); // on the plane: untouched
  // both selected: the other half keeps its own move
  const both: Vec3[] = base.map((v): Vec3 => [v[0], v[1], v[2]]);
  both[0] = [3, 1, 0];
  both[1] = [-5, 1, 0];
  applySymmetry(base, both, maps, [0, 0, 0]);
  assert.deepEqual(both[1], [-5, 1, 0]);
  // two axes: XY mirror reaches the diagonal partner
  const q: Vec3[] = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0]];
  const qm = buildSymmetryMaps(q, { x: true, y: true, z: false }, [0, 0, 0]);
  const qn = q.map((v): Vec3 => [v[0], v[1], v[2]]);
  qn[0] = [2, 3, 0];
  applySymmetry(q, qn, qm, [0, 0, 0]);
  assert.deepEqual(qn[1], [-2, 3, 0]);
  assert.deepEqual(qn[2], [2, -3, 0]);
  assert.deepEqual(qn[3], [-2, -3, 0]);
});

test("last operation re-runs Smart UV Project with a new angle and margin", async () => {
  const { applyLastOperation, LAST_OP_FIELDS } = await import("../src/engine/model3d/lastOperation.ts");
  assert.ok(LAST_OP_FIELDS.smartUv.some((f) => f.key === "angle"));
  const mesh = cube();
  const sel = { vertices: [], edges: [], faces: [] };
  const ctx = { uv: { texW: 64, texH: 64, scale: [1, 1, 1] as Vec3 } };
  const a = applyLastOperation("smartUv", mesh, "face", sel, { angle: 66, margin: 1 }, ctx);
  const b = applyLastOperation("smartUv", mesh, "face", sel, { angle: 120, margin: 4 }, ctx);
  assert.ok(a && b);
  assert.equal(uvIslands(a!.mesh).length, 6);
  assert.ok(uvIslands(b!.mesh).length <= 6);
  assert.deepEqual(mesh.faces[0].uvs, cube().faces[0].uvs); // the input mesh is not mutated
});
