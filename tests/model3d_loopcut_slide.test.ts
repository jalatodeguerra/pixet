import test from "node:test";
import assert from "node:assert/strict";

import { collectUniqueEdges } from "../src/engine/model3d/boxSelect.ts";
import {
  applyEdgeRingCut,
  findEdgeRing,
  loopCutEdges,
  ringCutParams,
  ringCutSegments,
} from "../src/engine/model3d/loopCut.ts";
import {
  edgeSlideMoves,
  pickSlideNeighbor,
  planSlide,
  slideFactorFromMouse,
  slideVertices,
} from "../src/engine/model3d/edgeSlide.ts";
import type { PolyFace, PolyMeshData, Vec3 } from "../src/engine/model3d/types.ts";

/** w x h quad grid in the XY plane, vertices at (x*10, y*10, 0), vertex index = y*(w+1)+x. */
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
        uvs: [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]],
        materialId: "m",
      });
    }
  }
  return { vertices, faces };
}

/** Counts vertices lying strictly inside another face's edge (T-junctions). */
function tJunctions(mesh: PolyMeshData): number {
  const used = new Set<number>();
  for (const f of mesh.faces) for (const v of f.verts) used.add(v);
  let count = 0;
  for (const f of mesh.faces) {
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % n];
      const pa = mesh.vertices[a];
      const pb = mesh.vertices[b];
      const ab = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
      const len2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
      for (const v of used) {
        if (v === a || v === b) continue;
        const p = mesh.vertices[v];
        const ap = [p[0] - pa[0], p[1] - pa[1], p[2] - pa[2]];
        const t = (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / len2;
        if (t <= 1e-6 || t >= 1 - 1e-6) continue;
        const d = Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t);
        if (d < 1e-5) count++;
      }
    }
  }
  return count;
}

function totalArea(mesh: PolyMeshData): number {
  let area = 0;
  for (const f of mesh.faces) {
    const p = f.verts.map((v) => mesh.vertices[v]);
    for (let i = 1; i + 1 < p.length; i++) {
      const ux = p[i][0] - p[0][0];
      const uy = p[i][1] - p[0][1];
      const vx = p[i + 1][0] - p[0][0];
      const vy = p[i + 1][1] - p[0][1];
      area += Math.abs(ux * vy - uy * vx) / 2;
    }
  }
  return area;
}

test("ringCutParams: even spacing, slide toward B / A, clamped off the neighbour loops", () => {
  assert.deepEqual(ringCutParams(1, 0), [0.5]);
  assert.deepEqual(ringCutParams(3, 0), [0.25, 0.5, 0.75]);
  assert.equal(ringCutParams(1, 0.5)[0], 0.75);
  assert.equal(ringCutParams(1, -0.5)[0], 0.25);
  assert.equal(ringCutParams(1, 1)[0], 0.99);
  assert.equal(ringCutParams(1, -1)[0], 0.01);
  assert.equal(ringCutParams(100, 0).length, 32);
  assert.equal(ringCutParams(0, 0).length, 1);
});

test("edge ring on a grid runs across the whole row of quads and stops at the boundary", () => {
  const g = grid(4, 3);
  // Vertical edge in the second row, between x=1 and x=2 columns: ring runs horizontally across row 1? it crosses the quads in that row.
  const edge: [number, number] = [1 + 1 * 5, 1 + 2 * 5]; // (1,1) -> (1,2) vertical edge
  const ring = findEdgeRing(g, [edge]);
  assert.equal(ring.quads.length, 4);
  assert.ok(ring.quads.every((q) => q.faceId.endsWith("_1")));
  assert.equal(ring.orient.size, 5);
  assert.equal(ring.triangles.length, 0);
});

test("cutting 3 loops adds 3 vertices per crossed edge, 3 strips per quad, keeps area and has no T-junctions", () => {
  const g = grid(4, 3);
  const ring = findEdgeRing(g, [[6, 11]]);
  const res = applyEdgeRingCut(g, ring, 3, 0);
  assert.equal(res.cutFaceCount, 4);
  assert.equal(res.mesh.vertices.length, g.vertices.length + 5 * 3);
  assert.equal(res.mesh.faces.length, g.faces.length + 4 * 3);
  assert.equal(res.newEdges.length, 4 * 3);
  assert.equal(tJunctions(res.mesh), 0);
  assert.ok(Math.abs(totalArea(res.mesh) - totalArea(g)) < 1e-6);
  // Even spacing: the new horizontal loops sit at x = 15, 20, 25 style positions along the cut edges? the ring crosses vertical edges
  // so new vertices lie between y=10 and y=20 at 12.5, 15, 17.5.
  const ys = new Set(res.mesh.vertices.slice(g.vertices.length).map((v) => v[1]));
  assert.deepEqual([...ys].sort((a, b) => a - b), [12.5, 15, 17.5]);
  assert.equal(g.faces.length, 12, "input mesh is not mutated");
});

test("slide factor moves every new loop toward the same side along the ring", () => {
  const g = grid(4, 3);
  const ring = findEdgeRing(g, [[6, 11]]);
  const centered = applyEdgeRingCut(g, ring, 1, 0).mesh;
  const slid = applyEdgeRingCut(g, ring, 1, 0.5).mesh;
  const added = (m: PolyMeshData) => m.vertices.slice(g.vertices.length).map((v) => v[1]);
  assert.deepEqual(new Set(added(centered)), new Set([15]));
  const ys = new Set(added(slid));
  assert.equal(ys.size, 1, "all loop vertices slide to the same height");
  assert.ok([12.5, 17.5].includes([...ys][0]));
  const segs = ringCutSegments(g, ring, 1, 0.5);
  assert.equal(segs.length, 4);
  for (const [a, b] of segs) assert.equal(a[1], b[1]);
});

test("ring on a closed cube stays closed; triangles at the ring end are split (no T-junction)", () => {
  // Strip of 2 quads ending in a triangle on the right: quads (0,1,5,4),(1,2,6,5); triangle (2,3,6) hmm shares edge 2-6.
  const mesh: PolyMeshData = {
    vertices: [
      [0, 0, 0], [10, 0, 0], [20, 0, 0], [30, 0, 0],
      [0, 10, 0], [10, 10, 0], [20, 10, 0], [30, 10, 0],
    ],
    faces: [
      { id: "a", verts: [0, 1, 5, 4], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], materialId: "m" },
      { id: "b", verts: [1, 2, 6, 5], uvs: [[1, 0], [2, 0], [2, 1], [1, 1]], materialId: "m" },
      { id: "t1", verts: [2, 3, 6], uvs: [[2, 0], [3, 0], [2, 1]], materialId: "m" },
      { id: "t2", verts: [3, 7, 6], uvs: [[3, 0], [3, 1], [2, 1]], materialId: "m" },
    ],
  };
  // Cut across the bottom edge of quad a (0-1): ring a -> b, then hits triangle t1 on edge 2-6.
  const ring = findEdgeRing(mesh, [[0, 4]]);
  assert.deepEqual(ring.quads.map((q) => q.faceId), ["a", "b"]);
  assert.deepEqual(ring.triangles, ["t1"]);
  assert.ok(tJunctions(applyEdgeRingCut(mesh, ring, 1, 0).mesh) === 0);
  const res = applyEdgeRingCut(mesh, ring, 2, 0.3);
  assert.equal(res.splitTriangles, 1);
  assert.equal(tJunctions(res.mesh), 0);
  assert.ok(Math.abs(totalArea(res.mesh) - totalArea(mesh)) < 1e-6);
  // t1 became 3 triangles (2 cuts => 3 fan pieces), plus ids stay unique.
  const ids = res.mesh.faces.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(res.mesh.faces.filter((f) => f.id.startsWith("t1")).length, 3);
});

test("a triangle touched by two rings is split on both edges without T-junctions", () => {
  // Triangle (0,1,2) with a quad below edge 0-1 and a rhombus across the hypotenuse 1-2.
  const mesh: PolyMeshData = {
    vertices: [[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, -10, 0], [10, -10, 0], [20, 10, 0], [10, 20, 0]],
    faces: [
      { id: "t", verts: [0, 1, 2], uvs: [[0, 0], [1, 0], [0, 1]], materialId: "m" },
      { id: "q1", verts: [3, 4, 1, 0], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], materialId: "m" },
      { id: "q2", verts: [1, 5, 6, 2], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], materialId: "m" },
    ],
  };
  const ring = findEdgeRing(mesh, [[0, 1], [1, 2]]);
  assert.deepEqual(ring.quads.map((q) => q.faceId).sort(), ["q1", "q2"]);
  assert.deepEqual(ring.triangles, ["t"]);
  for (const [cuts, factor] of [[1, 0], [2, 0.2]] as const) {
    const res = applyEdgeRingCut(mesh, ring, cuts, factor);
    assert.equal(tJunctions(res.mesh), 0, `cuts=${cuts}`);
    assert.ok(Math.abs(totalArea(res.mesh) - totalArea(mesh)) < 1e-6);
    const ids = res.mesh.faces.map((f) => f.id);
    assert.equal(new Set(ids).size, ids.length);
  }
});

test("loopCutEdges (non-modal) cuts a cube ring and keeps it a closed manifold", () => {
  const cube: PolyMeshData = {
    vertices: [
      [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
      [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
    ],
    faces: [
      [0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7],
    ].map((v, i) => ({ id: `f${i}`, verts: v, uvs: v.map(() => [0, 0] as [number, number]), materialId: "m" })),
  };
  const edge = collectUniqueEdges(cube)[0];
  const res = loopCutEdges(cube, [edge]);
  assert.equal(res.cutFaceCount, 4);
  assert.equal(res.splitTriangles, 0);
  const counts = new Map<string, number>();
  for (const f of res.mesh.faces) {
    for (let i = 0; i < f.verts.length; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % f.verts.length];
      const k = a < b ? `${a}:${b}` : `${b}:${a}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
  for (const [k, n] of counts) assert.equal(n, 2, `edge ${k}`);
});

test("edge slide plan on a grid loop pairs the sides and slides the loop as one", () => {
  const g = grid(4, 4);
  // Select the horizontal loop at y=2: vertices 10..14.
  const loop = [10, 11, 12, 13, 14];
  const plan = planSlide(g, loop);
  assert.ok(plan);
  assert.equal(plan.mode, "edge");
  assert.equal(plan.verts.length, 5);
  // Every vertex has one neighbour below (y=1) on one side and one above (y=3) on the other.
  const sideOfA = new Set(plan.verts.map((s) => Math.sign(g.vertices[s.a as number][1] - 20)));
  const sideOfB = new Set(plan.verts.map((s) => Math.sign(g.vertices[s.b as number][1] - 20)));
  assert.equal(sideOfA.size, 1);
  assert.equal(sideOfB.size, 1);
  assert.notEqual([...sideOfA][0], [...sideOfB][0]);

  const { moves, amount } = edgeSlideMoves(plan, 0.5);
  assert.equal(moves.length, 5);
  const slid = slideVertices(g, moves, amount);
  const ys = new Set(loop.map((v) => slid.vertices[v][1]));
  assert.equal(ys.size, 1);
  assert.ok([15, 25].includes([...ys][0]));
  // Other vertices are untouched and the input is not mutated.
  assert.deepEqual(slid.vertices[0], g.vertices[0]);
  assert.equal(g.vertices[10][1], 20);

  // Negative factor goes the other way; |1| reaches the neighbouring vertex (clamped to the edge).
  const other = edgeSlideMoves(plan, -1);
  const reached = slideVertices(g, other.moves, other.amount);
  assert.ok([10, 30].includes(reached.vertices[12][1]));
  assert.notEqual(reached.vertices[12][1], ys.values().next().value === 15 ? 25 : 15);
  const over = edgeSlideMoves(plan, 5);
  assert.equal(over.amount, 1);
});

test("edge slide on a boundary loop only has one side", () => {
  const g = grid(3, 3);
  const plan = planSlide(g, [0, 1, 2, 3]);
  assert.ok(plan);
  assert.equal(plan.mode, "edge");
  assert.ok(plan.verts.every((s) => (s.a === null) !== (s.b === null)));
});

test("a single vertex plans a vertex slide with every neighbour as candidate", () => {
  const g = grid(2, 2);
  const plan = planSlide(g, [4]);
  assert.ok(plan);
  assert.equal(plan.mode, "vertex");
  assert.deepEqual(plan.candidates.get(4), [1, 3, 5, 7]);
  const moved = slideVertices(g, [{ v: 4, target: 5 }], 0.25);
  assert.deepEqual(moved.vertices[4], [12.5, 10, 0]);
  assert.equal(planSlide(g, []), null);
});

test("slide mouse mapping: factor follows the pointer along the reference edge; neighbour pick follows direction", () => {
  const origin: [number, number] = [100, 100];
  assert.equal(slideFactorFromMouse(origin, [200, 100], null, [50, 0]), 0.5);
  assert.equal(slideFactorFromMouse(origin, [200, 100], null, [-500, 0]), -1);
  assert.equal(slideFactorFromMouse(origin, null, [100, 0], [0, 50]), 0.5); // only B (up): moving down = toward A
  assert.equal(slideFactorFromMouse(origin, null, null, [10, 10]), 0);
  const cands: Array<[number, number] | null> = [[200, 100], [100, 200], null, [0, 100]];
  assert.equal(pickSlideNeighbor(origin, cands, [30, 2]), 0);
  assert.equal(pickSlideNeighbor(origin, cands, [-1, 30]), 1);
  assert.equal(pickSlideNeighbor(origin, cands, [-30, 0]), 3);
  assert.equal(pickSlideNeighbor(origin, cands, [1, 1]), -1);
});
