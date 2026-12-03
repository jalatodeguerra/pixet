import test from "node:test";
import assert from "node:assert/strict";

import {
  falloffWeight,
  objectProportionalWeights,
  proportionalWeights,
  selectionDistances,
  stepProportionalSize,
  transformMeshVerticesProportional,
  weightedOp,
  type FalloffKind,
} from "../src/engine/model3d/proportional.ts";
import {
  findSnapPoint,
  rayTriangle,
  snapActive,
  snapSourcePoint,
  snapTranslation,
  type SnapCandidates,
} from "../src/engine/model3d/snapTargets.ts";
import type { MeshWorldSpace } from "../src/engine/model3d/modalTransform.ts";
import type { PolyFace, PolyMeshData, Vec2, Vec3 } from "../src/engine/model3d/types.ts";

/** w x h quad grid in the XY plane, spacing 10, vertex index = y*(w+1)+x. */
function grid(w: number, h: number): PolyMeshData {
  const vertices: Vec3[] = [];
  for (let y = 0; y <= h; y++) for (let x = 0; x <= w; x++) vertices.push([x * 10, y * 10, 0]);
  const faces: PolyFace[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * (w + 1) + x;
      faces.push({
        id: `q${x}_${y}`,
        verts: [i, i + 1, i + w + 2, i + w + 1],
        uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
        materialId: "m",
      });
    }
  }
  return { vertices, faces };
}

const IDENTITY: MeshWorldSpace = {
  worldMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  inverseWorldMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  ppu: 1,
  nodePivot: [0, 0, 0],
};

test("falloff curves hit 1 at the selection and 0 at the radius", () => {
  const kinds: FalloffKind[] = ["smooth", "sphere", "root", "sharp", "linear"];
  for (const k of kinds) {
    assert.equal(falloffWeight(k, 0, 10), 1, `${k} at 0`);
    assert.equal(falloffWeight(k, 10, 10), 0, `${k} at radius`);
    assert.equal(falloffWeight(k, 11, 10), 0, `${k} past radius`);
  }
  assert.equal(falloffWeight("constant", 10, 10), 1);
  assert.equal(falloffWeight("constant", 10.1, 10), 0);
});

test("falloff curve shapes at half radius", () => {
  assert.equal(falloffWeight("linear", 5, 10), 0.5);
  assert.equal(falloffWeight("smooth", 5, 10), 0.5);
  assert.equal(falloffWeight("sharp", 5, 10), 0.25);
  assert.ok(Math.abs(falloffWeight("root", 5, 10) - Math.SQRT1_2) < 1e-9);
  assert.ok(Math.abs(falloffWeight("sphere", 5, 10) - Math.sqrt(0.75)) < 1e-9);
  // Ordering: sphere > root > linear > sharp.
  assert.ok(falloffWeight("sphere", 5, 10) > falloffWeight("root", 5, 10));
  assert.ok(falloffWeight("root", 5, 10) > falloffWeight("linear", 5, 10));
  assert.ok(falloffWeight("linear", 5, 10) > falloffWeight("sharp", 5, 10));
});

test("random falloff is deterministic per vertex and bounded by linear", () => {
  const a = falloffWeight("random", 2, 10, 7);
  assert.equal(a, falloffWeight("random", 2, 10, 7));
  assert.ok(a >= 0 && a <= falloffWeight("linear", 2, 10));
  assert.notEqual(falloffWeight("random", 2, 10, 7), falloffWeight("random", 2, 10, 8));
});

test("radius stepping scales by 1.1 and clamps", () => {
  assert.ok(Math.abs(stepProportionalSize(10, true) - 11) < 1e-6);
  assert.ok(Math.abs(stepProportionalSize(11, false) - 10) < 1e-6);
  assert.equal(stepProportionalSize(0.5, false), 0.5);
  assert.equal(stepProportionalSize(4096, true), 4096);
});

test("euclidean weights use the distance to the nearest selected vertex", () => {
  const mesh = grid(4, 0 + 1); // 5 x 2 vertices
  const weights = proportionalWeights({
    mesh,
    positions: mesh.vertices,
    selected: [0],
    radius: 25,
    falloff: "linear",
    connected: false,
  });
  assert.ok(!weights.has(0), "selected vertices are not weighted");
  assert.ok(Math.abs((weights.get(1) ?? 0) - 0.6) < 1e-9); // d=10
  assert.ok(Math.abs((weights.get(2) ?? 0) - 0.2) < 1e-9); // d=20
  assert.ok(!weights.has(3), "d=30 is outside the radius");
  const diag = weights.get(6); // (10,10): d = 14.14
  assert.ok(diag !== undefined && Math.abs(diag - (1 - Math.hypot(10, 10) / 25)) < 1e-9);
});

test("nearest of several selected vertices wins", () => {
  const mesh = grid(4, 1);
  const d = selectionDistances({ mesh, positions: mesh.vertices, selected: [0, 4], radius: 100, falloff: "linear", connected: false });
  assert.equal(d.get(2), 20);
  assert.equal(d.get(3), 10);
});

test("connected-only follows edges and skips disconnected islands", () => {
  // Two quads side by side but NOT sharing vertices (an island 15 units away).
  const a = grid(1, 1);
  const b = grid(1, 1);
  const vertices: Vec3[] = [...a.vertices, ...b.vertices.map((v): Vec3 => [v[0] + 15, v[1], v[2]])];
  const faces: PolyFace[] = [...a.faces, ...b.faces.map((f, i) => ({ ...f, id: `b${i}`, verts: f.verts.map((x) => x + 4) }))];
  const mesh: PolyMeshData = { vertices, faces };
  const euclid = proportionalWeights({ mesh, positions: vertices, selected: [0], radius: 30, falloff: "linear", connected: false });
  const conn = proportionalWeights({ mesh, positions: vertices, selected: [0], radius: 30, falloff: "linear", connected: true });
  assert.ok(euclid.has(4), "euclidean reaches the other island");
  assert.ok(![4, 5, 6, 7].some((v) => conn.has(v)), "connected-only does not");
  assert.ok(conn.has(1) && conn.has(2));
});

test("connected distance is geodesic: longer than the straight line around a gap", () => {
  // U-shaped strip: vertices 0 and 5 are close in space but far along the edges.
  const vertices: Vec3[] = [[0, 0, 0], [0, 10, 0], [0, 20, 0], [10, 20, 0], [10, 10, 0], [10, 0, 0]];
  const faces: PolyFace[] = [
    { id: "a", verts: [0, 1, 4, 5], uvs: [[0, 0], [0, 1], [1, 1], [1, 0]], materialId: "m" },
    { id: "b", verts: [1, 2, 3, 4], uvs: [[0, 0], [0, 1], [1, 1], [1, 0]], materialId: "m" },
  ];
  const mesh: PolyMeshData = { vertices, faces };
  const e = selectionDistances({ mesh, positions: vertices, selected: [0], radius: 100, falloff: "linear", connected: false });
  const c = selectionDistances({ mesh, positions: vertices, selected: [0], radius: 100, falloff: "linear", connected: true });
  assert.equal(e.get(5), 10);
  assert.equal(c.get(5), 10); // 0-5 is a direct edge here
  assert.ok(Math.abs((e.get(3) ?? 0) - Math.hypot(10, 20)) < 1e-9);
  assert.equal(c.get(3), 30); // along edges, not through the gap
});

test("weightedOp scales grab, rotate and scale strength", () => {
  const g = weightedOp({ kind: "grab", translation: [10, 0, 0], valuePx: 10 }, 0.25);
  assert.equal(g.kind === "grab" && g.translation[0], 2.5);
  const r = weightedOp({ kind: "rotate", axis: [0, 0, 1], angleRad: 2 }, 0.5);
  assert.equal(r.kind === "rotate" && r.angleRad, 1);
  const s = weightedOp({ kind: "scale", axis: null, factor: 3 }, 0.5);
  assert.equal(s.kind === "scale" && s.factor, 2);
});

test("proportional grab moves selected fully and neighbours partially", () => {
  const mesh = grid(4, 1);
  const weights = proportionalWeights({ mesh, positions: mesh.vertices, selected: [0], radius: 20, falloff: "linear", connected: false });
  const out = transformMeshVerticesProportional(mesh, [0], weights, IDENTITY, { kind: "grab", translation: [0, 0, 8], valuePx: 8 }, [0, 0, 0]);
  assert.equal(out.vertices[0][2], 8);
  assert.ok(Math.abs(out.vertices[1][2] - 4) < 1e-9); // d=10 of 20 -> 0.5
  assert.equal(out.vertices[2][2], 0); // d=20 -> weight 0
  assert.equal(mesh.vertices[0][2], 0, "input is not mutated");
});

test("ctrl inverts the snap toggle", () => {
  assert.equal(snapActive(false, false), false);
  assert.equal(snapActive(true, false), true);
  assert.equal(snapActive(false, true), true);
  assert.equal(snapActive(true, true), false);
});

// Orthographic-looking projection: screen = (x, -y) * 2 + (100, 100).
const project = (p: Vec3): Vec2 => [100 + p[0] * 2, 100 - p[1] * 2];

const CANDS: SnapCandidates = {
  vertices: [[0, 0, 0], [10, 0, 0], [10, 10, 0]],
  edges: [[[0, 0, 0], [10, 0, 0]], [[10, 0, 0], [10, 10, 0]]],
  faces: [[[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]]],
};

test("vertex snap picks the nearest vertex within the threshold", () => {
  const hit = findSnapPoint(CANDS, { target: "vertex", pointer: [121, 101], project, thresholdPx: 12 });
  assert.deepEqual(hit?.point, [10, 0, 0]);
  assert.equal(findSnapPoint(CANDS, { target: "vertex", pointer: [200, 200], project, thresholdPx: 12 }), null);
});

test("edge snap returns the closest point on the edge", () => {
  const hit = findSnapPoint(CANDS, { target: "edge", pointer: [108, 104], project, thresholdPx: 12 });
  assert.ok(hit);
  assert.equal(hit.kind, "edge");
  assert.ok(Math.abs(hit.point[0] - 4) < 1e-9 && Math.abs(hit.point[1]) < 1e-9);
});

test("edge center snap returns edge midpoints", () => {
  const hit = findSnapPoint(CANDS, { target: "edgeCenter", pointer: [112, 98], project, thresholdPx: 12 });
  assert.deepEqual(hit?.point, [5, 0, 0]);
  assert.equal(findSnapPoint(CANDS, { target: "edgeCenter", pointer: [100, 100], project, thresholdPx: 3 }), null);
});

test("face snap projects the pointer ray onto the nearest face", () => {
  const hit = findSnapPoint(CANDS, {
    target: "face",
    pointer: [0, 0],
    project,
    ray: { origin: [3, 4, 50], dir: [0, 0, -1] },
    thresholdPx: 12,
  });
  assert.deepEqual(hit?.point, [3, 4, 0]);
  const miss = findSnapPoint(CANDS, { target: "face", pointer: [0, 0], project, ray: { origin: [30, 4, 50], dir: [0, 0, -1] }, thresholdPx: 12 });
  assert.equal(miss, null);
});

test("rayTriangle ignores triangles behind the ray", () => {
  assert.equal(rayTriangle({ origin: [1, 1, -5], dir: [0, 0, -1] }, [0, 0, 0], [5, 0, 0], [0, 5, 0]), null);
});

test("increment target never produces an element hit", () => {
  assert.equal(findSnapPoint(CANDS, { target: "increment", pointer: [100, 100], project, thresholdPx: 50 }), null);
});

test("snap source point: center, active and closest-to-start", () => {
  const moving: Vec3[] = [[0, 0, 0], [20, 0, 0]];
  const base = { moving, pivot: [10, 0, 0] as Vec3, active: [20, 0, 0] as Vec3, startPointer: [101, 100] as Vec2, project };
  assert.deepEqual(snapSourcePoint({ ...base, snapWith: "center" }), [10, 0, 0]);
  assert.deepEqual(snapSourcePoint({ ...base, snapWith: "active" }), [20, 0, 0]);
  assert.deepEqual(snapSourcePoint({ ...base, snapWith: "closest" }), [0, 0, 0]);
  assert.deepEqual(snapSourcePoint({ ...base, snapWith: "active", active: null }), [10, 0, 0]);
});

test("snap translation lands the source on the target", () => {
  const src: Vec3 = [0, 0, 0];
  const t = snapTranslation(src, [10, 10, 0]);
  assert.deepEqual([src[0] + t[0], src[1] + t[1], src[2] + t[2]], [10, 10, 0]);
});

test("object proportional weights follow the falloff by distance to the nearest selected origin", () => {
  const nodes = [
    { id: "a", position: [0, 0, 0] as [number, number, number] },
    { id: "near", position: [5, 0, 0] as [number, number, number] },
    { id: "far", position: [20, 0, 0] as [number, number, number] },
    { id: "edge", position: [10, 0, 0] as [number, number, number] },
  ];
  const w = objectProportionalWeights({ nodes, selected: new Set(["a"]), radius: 10, falloff: "linear" });
  assert.ok(Math.abs((w.get("near") ?? 0) - 0.5) < 1e-9);
  assert.equal(w.has("far"), false);
  assert.equal(w.has("edge"), false); // weight 0 at the radius
  assert.equal(w.has("a"), false);
  const c = objectProportionalWeights({ nodes, selected: new Set(["a"]), radius: 10, falloff: "constant" });
  assert.equal(c.get("near"), 1);
  // Several selected nodes: the nearest one wins.
  const m = objectProportionalWeights({ nodes, selected: new Set(["a", "far"]), radius: 20, falloff: "linear" });
  assert.ok(Math.abs((m.get("edge") ?? 0) - 0.5) < 1e-9); // 10 from both
  assert.equal(objectProportionalWeights({ nodes, selected: new Set(), radius: 10, falloff: "linear" }).size, 0);
});

test("object proportional weights skip locked nodes and nodes that follow a transformed ancestor", () => {
  const nodes = [
    { id: "sel", position: [0, 0, 0] as [number, number, number] },
    { id: "child", parentId: "sel", position: [1, 0, 0] as [number, number, number] },
    { id: "locked", locked: true, position: [1, 0, 0] as [number, number, number] },
    { id: "p", position: [2, 0, 0] as [number, number, number] },
    { id: "pc", parentId: "p", position: [2, 1, 0] as [number, number, number] },
    { id: "gc", parentId: "pc", position: [2, 2, 0] as [number, number, number] },
  ];
  const w = objectProportionalWeights({ nodes, selected: new Set(["sel"]), radius: 10, falloff: "linear" });
  assert.deepEqual([...w.keys()], ["p"]);
});
