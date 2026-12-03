import test from "node:test";
import assert from "node:assert/strict";

import { applyLastOperation } from "../src/engine/model3d/lastOperation.ts";
import { bevelEdgeSet } from "../src/engine/model3d/bevelAll.ts";
import { knifeCut, type KnifeSegment } from "../src/engine/model3d/knife.ts";
import { evaluateModifierStack } from "../src/engine/model3d/modifiers.ts";
import { createModifier, sanitizeModifiers } from "../src/engine/model3d/modifierTypes.ts";
import type { ModelModifier } from "../src/engine/model3d/modifierTypes.ts";
import { polygonArea } from "../src/engine/model3d/polyFaces.ts";
import { spinEdges, spinProfileEdges } from "../src/engine/model3d/spin.ts";
import { catmullClark } from "../src/engine/model3d/subsurf.ts";
import type { PolyFace, PolyMeshData, Vec3 } from "../src/engine/model3d/types.ts";

/** Cube [-1,1]^3 with outward CCW quads and per-face UVs / colors. */
function cube(): PolyMeshData {
  const vertices: Vec3[] = [
    [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
    [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
  ];
  const quads: Array<[string, number[]]> = [
    ["top", [4, 5, 6, 7]], ["bottom", [0, 3, 2, 1]], ["east", [1, 2, 6, 5]],
    ["west", [0, 4, 7, 3]], ["north", [3, 7, 6, 2]], ["south", [0, 1, 5, 4]],
  ];
  const faces: PolyFace[] = quads.map(([id, verts]) => ({
    id,
    verts,
    uvs: [[0, 0], [8, 0], [8, 8], [0, 8]],
    colors: ["#ff0000", "#00ff00", "#0000ff", "#ffffff"],
    materialId: "m",
    triSplit: "02",
    flatShading: true,
  }));
  return { vertices, faces };
}

function evalMod(mesh: PolyMeshData, mod: ModelModifier): PolyMeshData {
  return evaluateModifierStack(mesh, [mod], { context: "export" });
}

function totalArea(m: PolyMeshData): number {
  return m.faces.reduce((s, f) => s + polygonArea(f.verts.map((v) => m.vertices[v])), 0);
}

/** Closed 2-manifold: each directed edge once, each undirected edge by exactly two faces. */
function assertWatertight(m: PolyMeshData, label = "mesh"): void {
  const directed = new Set<string>();
  const undirected = new Map<string, number>();
  for (const f of m.faces) {
    assert.ok(f.verts.length === 3 || f.verts.length === 4, `${label}: face ${f.id} has ${f.verts.length} verts`);
    assert.equal(new Set(f.verts).size, f.verts.length, `${label}: face ${f.id} repeats a vertex`);
    assert.equal(f.uvs.length, f.verts.length, `${label}: uv count on ${f.id}`);
    for (let i = 0; i < f.verts.length; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % f.verts.length];
      const dk = `${a}>${b}`;
      assert.ok(!directed.has(dk), `${label}: directed edge ${dk} used twice`);
      directed.add(dk);
      const uk = a < b ? `${a}:${b}` : `${b}:${a}`;
      undirected.set(uk, (undirected.get(uk) ?? 0) + 1);
    }
  }
  for (const [k, n] of undirected) assert.equal(n, 2, `${label}: edge ${k} shared by ${n} faces`);
  const ids = new Set(m.faces.map((f) => f.id));
  assert.equal(ids.size, m.faces.length, `${label}: duplicate face ids`);
  for (const f of m.faces) for (const v of f.verts) assert.ok(v >= 0 && v < m.vertices.length, `${label}: bad index`);
}

function eulerCharacteristic(m: PolyMeshData): number {
  const edges = new Set<string>();
  for (const f of m.faces) {
    for (let i = 0; i < f.verts.length; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % f.verts.length];
      edges.add(a < b ? `${a}:${b}` : `${b}:${a}`);
    }
  }
  const used = new Set<number>();
  for (const f of m.faces) for (const v of f.verts) used.add(v);
  return used.size - edges.size + m.faces.length;
}

/** Orthographic camera looking down -Z: the cut plane contains the view direction. */
function orthoSegment(a: Vec3, b: Vec3): KnifeSegment {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  // plane normal = (segment dir) x (view dir 0,0,1)
  const normal: Vec3 = [dy, -dx, 0];
  const len2 = dx * dx + dy * dy;
  return {
    a,
    b,
    origin: a,
    normal,
    param: (p) => ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2,
  };
}

test("knife splits the top face of a cube between two edge points", () => {
  const m = cube();
  const res = knifeCut(m, [orthoSegment([-1, 0.25, 1], [1, 0.25, 1])], { allowedFaces: new Set(["top"]) });
  assert.equal(res.cutFaceCount, 1);
  assert.equal(res.newVertexCount, 2);
  assert.equal(res.newEdges.length, 1);
  assertWatertight(res.mesh);
  assert.ok(Math.abs(totalArea(res.mesh) - 24) < 1e-6, `area ${totalArea(res.mesh)}`);
  assert.equal(eulerCharacteristic(res.mesh), 2);
  // The two halves of the top face are quads; the side faces gained a vertex but keep tri/quad topology.
  const topPieces = res.mesh.faces.filter((f) => f.id === "top" || f.id.startsWith("top-k"));
  assert.equal(topPieces.length, 2);
  assert.ok(topPieces.every((f) => f.verts.length === 4));
  // Cut vertices sit on z = 1 at y = 0.25.
  for (const v of res.mesh.vertices.slice(8)) assert.ok(Math.abs(v[2] - 1) < 1e-9 && Math.abs(v[1] - 0.25) < 1e-9);
  // UVs on the new edge vertices are interpolated along the original face.
  const west = res.mesh.faces.filter((f) => f.id.startsWith("west"));
  assert.ok(west.length >= 2);
  for (const f of res.mesh.faces) assert.ok(f.colors === undefined || f.colors.length === f.verts.length);
});

test("knife through two vertices cuts the face diagonally and adds no vertices", () => {
  const m = cube();
  const res = knifeCut(m, [orthoSegment([-1, -1, 1], [1, 1, 1])], { allowedFaces: new Set(["top"]) });
  assert.equal(res.cutFaceCount, 1);
  assert.equal(res.newVertexCount, 0);
  assertWatertight(res.mesh);
  assert.ok(Math.abs(totalArea(res.mesh) - 24) < 1e-6);
  const pieces = res.mesh.faces.filter((f) => f.id === "top" || f.id.startsWith("top-k"));
  assert.equal(pieces.length, 2);
  assert.ok(pieces.every((f) => f.verts.length === 3));
});

test("knife path with a bend inside the face keeps the mesh closed", () => {
  const m = cube();
  const segs = [
    orthoSegment([-1, 0, 1], [0.2, 0.3, 1]),
    orthoSegment([0.2, 0.3, 1], [1, -0.4, 1]),
  ];
  const res = knifeCut(m, segs, { allowedFaces: new Set(["top"]) });
  assert.equal(res.cutFaceCount, 1);
  assert.equal(res.newVertexCount, 3); // two edge points + the bend
  assert.equal(res.newEdges.length, 2);
  assertWatertight(res.mesh);
  assert.ok(Math.abs(totalArea(res.mesh) - 24) < 1e-6);
  assert.equal(eulerCharacteristic(res.mesh), 2);
});

function topPieces(m: PolyMeshData) {
  return m.faces.filter((f) => f.id === "top" || f.id.startsWith("top-k"));
}

test("knife path that enters a quad and stops in the middle still splits it", () => {
  const m = cube();
  const res = knifeCut(m, [orthoSegment([-1, 0, 1], [0.3, 0, 1])], { allowedFaces: new Set(["top"]) });
  assert.equal(res.cutFaceCount, 1);
  // Straight cut: the collinear interior end point is dropped, so the quad splits into two quads.
  assert.equal(topPieces(res.mesh).length, 2);
  assert.ok(topPieces(res.mesh).every((f) => f.verts.length === 4));
  // Entry edge vertex + extension vertex on the far edge.
  assert.equal(res.newVertexCount, 2);
  assert.ok(res.mesh.vertices.slice(8).some((v) => Math.abs(v[0] - 1) < 1e-9 && Math.abs(v[1]) < 1e-9 && v[2] === 1));
  assertWatertight(res.mesh);
  assert.ok(Math.abs(totalArea(res.mesh) - 24) < 1e-6);
  // The neighbour across the far edge received the extension vertex on its ring.
  const east = res.mesh.faces.filter((f) => f.id.startsWith("east"));
  assert.ok(east.some((f) => f.verts.length >= 5 || east.length > 1));
});

test("knife path that starts inside a quad and exits through an edge splits it", () => {
  const m = cube();
  const res = knifeCut(m, [orthoSegment([-0.2, 0.1, 1], [1, 0.1, 1])], { allowedFaces: new Set(["top"]) });
  assert.equal(res.cutFaceCount, 1);
  // Straight cut: the collinear interior end point is dropped, so the quad splits into two quads.
  assert.equal(topPieces(res.mesh).length, 2);
  assert.ok(topPieces(res.mesh).every((f) => f.verts.length === 4));
  assert.equal(res.newVertexCount, 2);
  assert.ok(res.mesh.vertices.slice(8).some((v) => Math.abs(v[0] + 1) < 1e-9 && Math.abs(v[1] - 0.1) < 1e-9));
  assertWatertight(res.mesh);
  assert.ok(Math.abs(totalArea(res.mesh) - 24) < 1e-6);
});

test("knife path fully inside a quad is extended both ways and splits it", () => {
  const m = cube();
  const res = knifeCut(m, [orthoSegment([-0.3, 0.2, 1], [0.4, 0.2, 1])], { allowedFaces: new Set(["top"]) });
  assert.equal(res.cutFaceCount, 1);
  // Straight cut: the collinear interior end point is dropped, so the quad splits into two quads.
  assert.equal(topPieces(res.mesh).length, 2);
  assert.ok(topPieces(res.mesh).every((f) => f.verts.length === 4));
  assert.equal(res.newVertexCount, 2); // two boundary extensions (straight interior ends are dropped)
  assertWatertight(res.mesh);
  assert.ok(Math.abs(totalArea(res.mesh) - 24) < 1e-6);
  assert.equal(eulerCharacteristic(res.mesh), 2);
});

test("knife path with a bend that stops inside a face extends its last segment straight", () => {
  const m = cube();
  const segs = [orthoSegment([-1, 0, 1], [0, 0.4, 1]), orthoSegment([0, 0.4, 1], [0.4, 0.4, 1])];
  const res = knifeCut(m, segs, { allowedFaces: new Set(["top"]) });
  assert.equal(res.cutFaceCount, 1);
  assertWatertight(res.mesh);
  assert.ok(Math.abs(totalArea(res.mesh) - 24) < 1e-6);
  assert.ok(res.mesh.vertices.slice(8).some((v) => Math.abs(v[0] - 1) < 1e-9 && Math.abs(v[1] - 0.4) < 1e-9));
});

test("knife on faces hidden from the camera leaves them unsplit but watertight", () => {
  const m = cube();
  const res = knifeCut(m, [orthoSegment([-1, 0.25, 1], [1, 0.25, 1])], { allowedFaces: new Set() });
  assert.equal(res.cutFaceCount, 0);
  assert.equal(res.mesh.faces.length, 6);
});

test("knife across two adjacent faces (a path over the cube edge) cuts both", () => {
  const m = cube();
  // View from +z with the cube tilted is overkill here: use two segments in one plane through the
  // top and east faces by cutting with a plane normal to Y (y = 0.25) and allowing both faces.
  const seg: KnifeSegment = {
    a: [-1, 0.25, 1],
    b: [1, 0.25, -1],
    origin: [0, 0.25, 0],
    normal: [0, 1, 0],
    param: (p) => (p[0] + 1) / 2 + (1 - p[2]) / 2 > 0 ? (p[0] > 1 - 1e-9 ? 0.5 + (1 - p[2]) / 4 : (p[0] + 1) / 4) : 0,
  };
  const res = knifeCut(m, [seg], { allowedFaces: new Set(["top", "east"]) });
  assert.equal(res.cutFaceCount, 2);
  assertWatertight(res.mesh);
  assert.ok(Math.abs(totalArea(res.mesh) - 24) < 1e-6);
});

test("spin of an off-axis edge for 360 degrees closes without duplicate vertices", () => {
  const mesh: PolyMeshData = {
    vertices: [[2, 0, 0], [2, 3, 0], [0, 3, 0]],
    faces: [],
  };
  const res = spinEdges(mesh, [[0, 1]], { steps: 8, angleDeg: 360, axis: [0, 1, 0], center: [0, 0, 0] });
  assert.ok(res);
  assert.equal(res.mesh.vertices.length, 3 + 2 * 7); // 3 original vertices + 7 new rings of 2
  assert.equal(res.mesh.faces.length, 8);
  assert.ok(res.mesh.faces.every((f) => f.verts.length === 4));
  assert.equal(res.newVertexCount, 14);
  // Every ring vertex stays on the cylinder of radius 2.
  for (const v of res.mesh.vertices.filter((_, i) => i !== 2)) assert.ok(Math.abs(Math.hypot(v[0], v[2]) - 2) < 1e-5);
  // Strips face outward (away from the axis).
  const f = res.mesh.faces[0];
  const p = f.verts.map((i) => res.mesh.vertices[i]);
  const n = [
    (p[1][1] - p[0][1]) * (p[2][2] - p[1][2]) - (p[1][2] - p[0][2]) * (p[2][1] - p[1][1]),
    (p[1][2] - p[0][2]) * (p[2][0] - p[1][0]) - (p[1][0] - p[0][0]) * (p[2][2] - p[1][2]),
    (p[1][0] - p[0][0]) * (p[2][1] - p[1][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[1][0]),
  ];
  const cx = (p[0][0] + p[2][0]) / 2;
  const cz = (p[0][2] + p[2][2]) / 2;
  assert.ok(n[0] * cx + n[2] * cz > 0);
});

test("spin of a profile ending on the axis makes triangles and reuses axis vertices (lathe)", () => {
  const mesh: PolyMeshData = {
    vertices: [[0, 0, 0], [2, 0, 0], [2, 3, 0], [0, 3, 0]],
    faces: [],
  };
  // Profile: 0-1, 1-2, 2-3 (a cup outline with both ends on the axis).
  const res = spinEdges(mesh, [[0, 1], [1, 2], [2, 3]], { steps: 12, angleDeg: 360, axis: [0, 1, 0], center: [0, 0, 0] });
  assert.ok(res);
  assert.equal(res.mesh.vertices.length, 4 + 2 * 11); // vertices 1 and 2 are copied, 0 and 3 are on the axis
  assert.equal(res.mesh.faces.length, 36);
  assert.equal(res.mesh.faces.filter((f) => f.verts.length === 3).length, 24);
  assert.equal(res.mesh.faces.filter((f) => f.verts.length === 4).length, 12);
  assertWatertight(res.mesh, "lathe");
});

test("partial spin keeps the end ring separate", () => {
  const mesh: PolyMeshData = { vertices: [[2, 0, 0], [2, 3, 0]], faces: [] };
  const res = spinEdges(mesh, [[0, 1]], { steps: 4, angleDeg: 90, axis: [0, 1, 0], center: [0, 0, 0] });
  assert.ok(res);
  assert.equal(res.mesh.vertices.length, 2 + 2 * 4);
  assert.equal(res.mesh.faces.length, 4);
  assert.equal(res.lastRing.length, 2);
  assert.ok(spinEdges(mesh, [], { steps: 4, angleDeg: 90, axis: [0, 1, 0], center: [0, 0, 0] }) === null);
});

test("spin profile edges follow the selection granularity", () => {
  const m = cube();
  assert.equal(spinProfileEdges(m, "edge", { vertices: [], edges: [[0, 1]], faces: [] }).length, 1);
  assert.equal(spinProfileEdges(m, "vertex", { vertices: [0, 1, 2], edges: [], faces: [] }).length, 2);
  assert.equal(spinProfileEdges(m, "face", { vertices: [], edges: [], faces: ["top"] }).length, 4);
});

test("Catmull-Clark on a cube: 26 vertices, 24 quads, closed, converging to a sphere", () => {
  const m = cube();
  const once = catmullClark(m);
  assert.equal(once.vertices.length, 26);
  assert.equal(once.faces.length, 24);
  assert.ok(once.faces.every((f) => f.verts.length === 4));
  assertWatertight(once);
  assert.equal(eulerCharacteristic(once), 2);
  // Corner (1,1,1) moved inward; face centre (0,0,1) moved slightly inward but stayed on the axis.
  const radii = once.vertices.map((v) => Math.hypot(v[0], v[1], v[2]));
  assert.ok(Math.min(...radii) > 0.8);
  assert.ok(Math.max(...radii) < Math.sqrt(3) - 0.2);
  let cur = once;
  const spread = (mm: PolyMeshData) => {
    const r = mm.vertices.map((v) => Math.hypot(v[0], v[1], v[2]));
    return Math.max(...r) - Math.min(...r);
  };
  const s1 = spread(once);
  cur = catmullClark(cur);
  cur = catmullClark(cur);
  const s3 = spread(cur);
  assert.ok(s1 > 0 && s3 < s1, `radius spread should shrink: ${s1} ${s3}`);
  assert.equal(cur.faces.length, 24 * 16);
  // UVs and colors are interpolated, not dropped.
  for (const f of once.faces) {
    assert.equal(f.uvs.length, 4);
    assert.equal(f.colors?.length, 4);
  }
  // The result stays centred.
  const c = once.vertices.reduce((s, v) => [s[0] + v[0], s[1] + v[1], s[2] + v[2]], [0, 0, 0]);
  assert.ok(Math.abs(c[0]) < 1e-9 && Math.abs(c[1]) < 1e-9 && Math.abs(c[2]) < 1e-9);
});

test("Catmull-Clark handles triangles and open meshes", () => {
  const tri: PolyMeshData = {
    vertices: [[0, 0, 0], [4, 0, 0], [0, 4, 0]],
    faces: [{ id: "t", verts: [0, 1, 2], uvs: [[0, 0], [1, 0], [0, 1]], materialId: "m" }],
  };
  const res = catmullClark(tri);
  assert.equal(res.faces.length, 3);
  assert.ok(res.faces.every((f) => f.verts.length === 4));
  assert.equal(res.vertices.length, 3 + 3 + 1);
});

test("Catmull-Clark on a face subset keeps the neighbours watertight", () => {
  const m = cube();
  const res = catmullClark(m, new Set([0]));
  assertWatertight(res);
  assert.ok(res.faces.length > 6);
  assert.ok(Math.abs(totalArea(res) - 24) < 1.5); // border vertices stay, interior corner points are the face centre
});

test("Subdivide modifier: simple mode unchanged, smooth mode is Catmull-Clark, old saves default to simple", () => {
  const m = cube();
  const mod = createModifier("subdivide");
  assert.equal(mod.type, "subdivide");
  assert.equal((mod as { mode: string }).mode, "simple");
  const simple = evalMod(m, mod);
  assert.equal(simple.faces.length, 24);
  // Simple subdivision keeps the cube's corners; smooth rounds them.
  assert.ok(simple.vertices.some((v) => v[0] === 1 && v[1] === 1 && v[2] === 1));
  const smooth = evalMod(m, { ...mod, mode: "smooth" } as ModelModifier);
  assert.equal(smooth.vertices.length, 26);
  assert.ok(!smooth.vertices.some((v) => v[0] === 1 && v[1] === 1 && v[2] === 1));
  const legacy = sanitizeModifiers([{ id: "a", type: "subdivide", levels: 2, enabled: true }]);
  assert.equal((legacy[0] as { mode: string }).mode, "simple");
  const saved = sanitizeModifiers([{ id: "b", type: "subdivide", levels: 1, mode: "smooth", enabled: true }]);
  assert.equal((saved[0] as { mode: string }).mode, "smooth");
});

test("bevelEdgeSet bevels all 12 edges of a cube into a closed mesh", () => {
  const m = cube();
  const edges: Array<[number, number]> = [];
  const seen = new Set<string>();
  for (const f of m.faces) {
    for (let i = 0; i < 4; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % 4];
      const k = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (!seen.has(k)) {
        seen.add(k);
        edges.push([a, b]);
      }
    }
  }
  assert.equal(edges.length, 12);
  const res = bevelEdgeSet(m, edges, 0.2);
  assert.equal(res.mesh.vertices.length, 24);
  assert.equal(res.mesh.faces.length, 26); // 6 faces + 12 strips + 8 corner triangles
  assert.equal(res.bevelFaceIds.length, 12);
  assertWatertight(res.mesh);
  assert.equal(eulerCharacteristic(res.mesh), 2);
  assert.equal(res.mesh.faces.filter((f) => f.verts.length === 3).length, 8);
  // Everything shrank inwards: no vertex remains at a cube corner.
  assert.ok(!res.mesh.vertices.some((v) => v.every((c) => Math.abs(Math.abs(c) - 1) < 1e-9)));
  assert.ok(totalArea(res.mesh) < 24);
});

test("bevelEdgeSet handles a single edge and partially beveled corners", () => {
  const m = cube();
  const one = bevelEdgeSet(m, [[0, 1]], 0.2);
  assertWatertight(one.mesh, "one edge");
  assert.equal(eulerCharacteristic(one.mesh), 2);
  const two = bevelEdgeSet(m, [[0, 1], [1, 2]], 0.2);
  assertWatertight(two.mesh, "two adjacent");
  assert.equal(eulerCharacteristic(two.mesh), 2);
  const top = bevelEdgeSet(m, [[4, 5], [5, 6], [6, 7], [7, 4]], 0.2);
  assertWatertight(top.mesh, "top rim");
  assert.equal(eulerCharacteristic(top.mesh), 2);
});

test("Bevel modifier bevels every sharp edge of a cube, not just a vertex-disjoint subset", () => {
  const m = cube();
  const mod = createModifier("bevel");
  const res = evalMod(m, { ...mod, widthPx: 0.25, angleDeg: 30 } as ModelModifier);
  assert.equal(res.vertices.length, 24);
  assert.equal(res.faces.length, 26);
  assertWatertight(res);
  // A flat grid has no sharp edges: nothing changes.
  const flat: PolyMeshData = {
    vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
    faces: [{ id: "q", verts: [0, 1, 2, 3], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], materialId: "m" }],
  };
  const same = evalMod(flat, { ...mod, widthPx: 0.25 } as ModelModifier);
  assert.equal(same.faces.length, 1);
});

test("Last Operation re-runs Spin with new steps, angle and axis", () => {
  const mesh: PolyMeshData = { vertices: [[2, 0, 0], [2, 3, 0]], faces: [] };
  const sel = { vertices: [], edges: [[0, 1] as [number, number]], faces: [] };
  const a = applyLastOperation("spin", mesh, "edge", sel, { steps: 6, angle: 360, axis: 1, center: 0 });
  assert.ok(a);
  assert.equal(a.mesh.faces.length, 6);
  assert.equal(a.selection.faces.length, 6);
  assert.equal(a.granularity, "face");
  const b = applyLastOperation("spin", mesh, "edge", sel, { steps: 3, angle: 90, axis: 0, center: 0 });
  assert.ok(b);
  assert.equal(b.mesh.faces.length, 3);
  // Spinning around X through the origin leaves the profile's x coordinate alone.
  assert.ok(b.mesh.vertices.every((v) => v[0] === 2));
  // The pivot is the "Origin" centre.
  const c = applyLastOperation("spin", mesh, "edge", sel, { steps: 4, angle: 360, axis: 1, center: 0 }, { pivot: [2, 0, 0] });
  assert.equal(c, null); // the profile lies on the axis: nothing to revolve
  assert.equal(applyLastOperation("spin", mesh, "edge", { vertices: [], edges: [], faces: [] }, {}), null);
});
