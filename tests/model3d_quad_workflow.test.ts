import test from "node:test";
import assert from "node:assert/strict";

import { createPrimitiveNode } from "../src/engine/model3d/primitives.ts";
import { polygonToFaces, polygonNormal, type PolyCorner } from "../src/engine/model3d/polyFaces.ts";
import {
  edgeLoop,
  edgeRing,
  faceLoop,
  facesFromSelection,
  selectFacesBySides,
  triangulateFaces,
  trisToQuads,
} from "../src/engine/model3d/quadOps.ts";
import { applyLastOperation, TRIS_TO_QUADS_PARAMS } from "../src/engine/model3d/lastOperation.ts";
import type { PolyFace, PolyMeshData, Vec2, Vec3 } from "../src/engine/model3d/types.ts";

function counts(mesh: PolyMeshData): { tris: number; quads: number } {
  let tris = 0;
  let quads = 0;
  for (const f of mesh.faces) (f.verts.length === 3 ? tris++ : quads++);
  return { tris, quads };
}

function ngon(n: number, r = 10): { corners: PolyCorner[]; verts: Vec3[] } {
  const verts: Vec3[] = [];
  const corners: PolyCorner[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    verts.push([r * Math.cos(a), 0, -r * Math.sin(a)]);
    corners.push({ v: i, uv: [i, i * 2], color: `#00${i.toString(16).padStart(2, "0")}00` });
  }
  return { corners, verts };
}

function decompose(corners: PolyCorner[], verts: Vec3[]): PolyFace[] {
  let seq = 0;
  return polygonToFaces(corners, verts, { materialId: "m" }, "f", () => `f-${++seq}`);
}

function area(verts: Vec3[], idx: number[]): number {
  return Math.hypot(...polygonNormal(idx.map((v) => verts[v]))) / 2;
}

test("polygonToFaces: convex polygons become quad-dominant", () => {
  for (const [n, quads, tris] of [
    [5, 1, 1],
    [6, 2, 0],
    [7, 2, 1],
    [8, 3, 0],
    [10, 4, 0],
    [12, 5, 0],
  ] as const) {
    const { corners, verts } = ngon(n);
    const faces = decompose(corners, verts);
    assert.deepEqual(counts({ vertices: verts, faces }), { tris, quads }, `${n}-gon`);
    const pn = polygonNormal(verts);
    let total = 0;
    for (const f of faces) {
      const fn = polygonNormal(f.verts.map((v) => verts[v]));
      assert.ok(fn[0] * pn[0] + fn[1] * pn[1] + fn[2] * pn[2] > 0, `${n}-gon face orientation`);
      total += area(verts, f.verts);
    }
    assert.ok(Math.abs(total - Math.hypot(pn[0], pn[1], pn[2]) / 2) < 1e-6, `${n}-gon area`);
  }
});

test("polygonToFaces: keeps per-corner UV and color", () => {
  const { corners, verts } = ngon(8);
  for (const f of decompose(corners, verts)) {
    f.verts.forEach((v, i) => {
      assert.deepEqual(f.uvs[i], [v, v * 2]);
      assert.equal(f.colors?.[i], corners[v].color);
    });
  }
});

test("polygonToFaces: quad with an inserted edge vertex gives 1 quad + 1 tri with no 180 degree corner", () => {
  const verts: Vec3[] = [
    [0, 0, 0],
    [5, 0, 0],
    [10, 0, 0],
    [10, 0, -10],
    [0, 0, -10],
  ];
  const corners: PolyCorner[] = verts.map((_, i) => ({ v: i, uv: [i, 0] as Vec2 }));
  const faces = decompose(corners, verts);
  assert.deepEqual(counts({ vertices: verts, faces }), { tris: 1, quads: 1 });
  for (const f of faces) {
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const a = verts[f.verts[(i + n - 1) % n]];
      const b = verts[f.verts[i]];
      const c = verts[f.verts[(i + 1) % n]];
      const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const bc: Vec3 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
      const cr = [ab[1] * bc[2] - ab[2] * bc[1], ab[2] * bc[0] - ab[0] * bc[2], ab[0] * bc[1] - ab[1] * bc[0]];
      assert.ok(Math.hypot(cr[0], cr[1], cr[2]) > 1e-6, "no collinear corner in a face");
    }
  }
});

test("polygonToFaces: an L-shaped hexagon is tiled exactly", () => {
  const verts: Vec3[] = [
    [0, 0, 0],
    [10, 0, 0],
    [10, 0, -5],
    [5, 0, -5],
    [5, 0, -10],
    [0, 0, -10],
  ];
  const corners: PolyCorner[] = verts.map((_, i) => ({ v: i, uv: [0, 0] as Vec2 }));
  const faces = decompose(corners, verts);
  const pn = polygonNormal(verts);
  const total = faces.reduce((s, f) => s + area(verts, f.verts), 0);
  assert.ok(Math.abs(total - Math.hypot(pn[0], pn[1], pn[2]) / 2) < 1e-6, "pieces tile the L exactly");
  assert.ok(faces.length <= 3);
});

// ---------------------------------------------------------------------------
// Tris to Quads / Triangulate
// ---------------------------------------------------------------------------

function gridMesh(nx: number, nz: number, quad: boolean): PolyMeshData {
  const vertices: Vec3[] = [];
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) vertices.push([i, 0, -j]);
  const at = (i: number, j: number) => j * (nx + 1) + i;
  const faces: PolyFace[] = [];
  const uv = (v: number): Vec2 => [vertices[v][0], -vertices[v][2]];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = at(i, j);
      const b = at(i + 1, j);
      const c = at(i + 1, j + 1);
      const d = at(i, j + 1);
      if (quad) {
        faces.push({ id: `q-${i}-${j}`, verts: [a, b, c, d], uvs: [a, b, c, d].map(uv), materialId: "m", triSplit: "02" });
      } else {
        faces.push({ id: `t-${i}-${j}-0`, verts: [a, b, c], uvs: [a, b, c].map(uv), materialId: "m" });
        faces.push({ id: `t-${i}-${j}-1`, verts: [a, c, d], uvs: [a, c, d].map(uv), materialId: "m" });
      }
    }
  }
  return { vertices, faces };
}

test("trisToQuads: a triangulated grid becomes an all-quad grid", () => {
  const mesh = gridMesh(3, 2, false);
  assert.deepEqual(counts(mesh), { tris: 12, quads: 0 });
  const res = trisToQuads(mesh, null);
  assert.equal(res.mergedCount, 6);
  assert.deepEqual(counts(res.mesh), { tris: 0, quads: 6 });
  for (const f of res.mesh.faces) {
    f.verts.forEach((v, i) => assert.deepEqual(f.uvs[i], [res.mesh.vertices[v][0], -res.mesh.vertices[v][2]]));
    assert.equal(f.verts.length, 4);
  }
  assert.equal(mesh.faces.length, 12, "input untouched");
});

test("trisToQuads: selection limits the candidates", () => {
  const mesh = gridMesh(2, 1, false);
  const res = trisToQuads(mesh, ["t-0-0-0", "t-0-0-1"]);
  assert.equal(res.mergedCount, 1);
  assert.deepEqual(counts(res.mesh), { tris: 2, quads: 1 });
  assert.equal(trisToQuads(mesh, ["t-0-0-0", "t-1-0-1"]).mergedCount, 0);
});

test("trisToQuads: respects material, UV seam, angle and convexity", () => {
  const base = gridMesh(1, 1, false);
  const m1 = structuredClone(base);
  m1.faces[1].materialId = "other";
  assert.equal(trisToQuads(m1, null).mergedCount, 0);
  assert.equal(trisToQuads(m1, null, { compareMaterials: false }).mergedCount, 1);

  const m2 = structuredClone(base);
  m2.faces[1].uvs = m2.faces[1].uvs.map((u) => [u[0] + 5, u[1]] as Vec2);
  assert.equal(trisToQuads(m2, null).mergedCount, 0);
  assert.equal(trisToQuads(m2, null, { compareUvs: false }).mergedCount, 1);

  const m3 = structuredClone(base);
  m3.vertices[3] = [0, 1, -1];
  assert.equal(trisToQuads(m3, null, { faceAngle: 40 }).mergedCount, 0);
  assert.equal(trisToQuads(m3, null, { faceAngle: 120, shapeAngle: 180 }).mergedCount, 1);

  const dart: PolyMeshData = {
    vertices: [[0, 0, 0], [4, 0, 0], [1, 0, -1], [0, 0, -4]],
    faces: [
      { id: "a", verts: [0, 1, 2], uvs: [[0, 0], [4, 0], [1, 1]], materialId: "m" },
      { id: "b", verts: [0, 2, 3], uvs: [[0, 0], [1, 1], [0, 4]], materialId: "m" },
    ],
  };
  assert.equal(trisToQuads(dart, null, { faceAngle: 180, shapeAngle: 180 }).mergedCount, 0);
});

test("trisToQuads: keeps per-corner colors", () => {
  const mesh = gridMesh(1, 1, false);
  mesh.faces[0].colors = ["#111111", "#222222", "#333333"];
  mesh.faces[1].colors = ["#111111", "#333333", "#444444"];
  const res = trisToQuads(mesh, null);
  assert.equal(res.mergedCount, 1);
  const q = res.mesh.faces[0];
  assert.equal(q.verts.length, 4);
  const byVert: Record<number, string> = { 0: "#111111", 1: "#222222", 3: "#333333", 2: "#444444" };
  // vertex ids in the grid: 0=(0,0) 1=(1,0) 2=(0,-1) 3=(1,-1); corners were a,b,c,d = 0,1,3,2
  const expected: Record<number, string> = { 0: "#111111", 1: "#222222", 3: "#333333", 2: "#444444" };
  q.verts.forEach((v, i) => assert.equal(q.colors?.[i], expected[v] ?? byVert[v]));
});

test("trisToQuads: an icosphere pairs into quads with relaxed limits", () => {
  const ico = createPrimitiveNode("icosphere", { sizePx: [16, 16, 16] }).mesh!;
  const res = trisToQuads(ico, null, { shapeAngle: 60, faceAngle: 60 });
  assert.ok(res.mergedCount > 0, "some icosphere pairs join");
  assert.equal(res.mesh.faces.length, 20 - res.mergedCount);
});

test("applyLastOperation trisToQuads: selection in face / vertex mode, null when nothing joins", () => {
  const mesh = gridMesh(2, 1, false);
  const none = { vertices: [], edges: [], faces: [] };
  const all = applyLastOperation("trisToQuads", mesh, "face", none, { ...TRIS_TO_QUADS_PARAMS });
  assert.ok(all);
  assert.deepEqual(counts(all.mesh), { tris: 0, quads: 2 });
  assert.equal(all.granularity, "face");
  const some = applyLastOperation(
    "trisToQuads",
    mesh,
    "face",
    { ...none, faces: ["t-0-0-0", "t-0-0-1"] },
    { ...TRIS_TO_QUADS_PARAMS }
  );
  assert.deepEqual(counts(some!.mesh), { tris: 2, quads: 1 });
  const verts = applyLastOperation("trisToQuads", mesh, "vertex", { ...none, vertices: [0, 1, 3, 4] }, { ...TRIS_TO_QUADS_PARAMS });
  assert.deepEqual(counts(verts!.mesh), { tris: 2, quads: 1 });
  assert.equal(applyLastOperation("trisToQuads", gridMesh(1, 1, true), "face", none, { ...TRIS_TO_QUADS_PARAMS }), null);
  assert.equal(facesFromSelection(mesh, "face", none), null);
});

test("triangulateFaces: quads split along their diagonal, UVs and colors preserved", () => {
  const mesh = gridMesh(2, 1, true);
  mesh.faces[0].colors = ["#aa0000", "#00aa00", "#0000aa", "#aaaa00"];
  mesh.faces[1].triSplit = "13";
  const res = triangulateFaces(mesh, null);
  assert.equal(res.splitCount, 2);
  assert.deepEqual(counts(res.mesh), { tris: 4, quads: 0 });
  assert.equal(new Set(res.mesh.faces.map((f) => f.id)).size, 4, "unique ids");
  const q0 = mesh.faces[0].verts;
  assert.deepEqual(res.mesh.faces[0].verts, [q0[0], q0[1], q0[2]]);
  assert.deepEqual(res.mesh.faces[1].verts, [q0[0], q0[2], q0[3]]);
  assert.deepEqual(res.mesh.faces[0].colors, ["#aa0000", "#00aa00", "#0000aa"]);
  const q = mesh.faces[1].verts;
  assert.deepEqual(res.mesh.faces[2].verts, [q[0], q[1], q[3]]);
  assert.deepEqual(res.mesh.faces[3].verts, [q[1], q[2], q[3]]);
  const one = triangulateFaces(mesh, ["q-0-0"]);
  assert.deepEqual(counts(one.mesh), { tris: 2, quads: 1 });
  const back = trisToQuads(res.mesh, null);
  assert.deepEqual(counts(back.mesh), { tris: 0, quads: 2 });
  assert.equal(triangulateFaces(gridMesh(1, 1, false), null).splitCount, 0);
});

// ---------------------------------------------------------------------------
// Selection: faces by sides, loops, rings
// ---------------------------------------------------------------------------

test("selectFacesBySides splits tris from quads", () => {
  const cone = createPrimitiveNode("cone", { segments: 8 }).mesh!;
  assert.equal(selectFacesBySides(cone, 3).length, 8);
  assert.equal(selectFacesBySides(cone, 4).length, 4);
  assert.equal(selectFacesBySides(cone, 4, new Set([cone.faces.find((f) => f.verts.length === 4)!.id])).length, 3);
});

test("edgeLoop walks straight through valence-4 vertices and stops at borders", () => {
  const mesh = gridMesh(4, 3, true);
  // interior row-1 edge between vertices (1,1) and (2,1): indices 6 and 7
  const loop = edgeLoop(mesh, [6, 7]);
  assert.equal(loop.length, 4, "the full row of 4 edges along x");
  assert.ok(loop.every(([a, b]) => Math.floor(a / 5) === 1 && Math.floor(b / 5) === 1));
  assert.equal(edgeLoop(mesh, [0, 1]).length, 1);
});

test("edgeLoop closes on an all-quad sphere and edgeRing crosses it", () => {
  const sph = createPrimitiveNode("quadSphere", { segments: 8 }).mesh!;
  const f = sph.faces[0];
  const e: [number, number] = [f.verts[0], f.verts[1]];
  const loop = edgeLoop(sph, e);
  assert.ok(loop.length >= 4);
  assert.equal(new Set(loop.map(([a, b]) => `${a}:${b}`)).size, loop.length, "no duplicates");
  assert.ok(edgeRing(sph, e).length >= 2);
});

test("faceLoop runs across quads and stops at triangles", () => {
  const mesh = gridMesh(4, 3, true);
  const f = mesh.faces.find((x) => x.id === "q-1-1")!;
  const vertical = faceLoop(mesh, "q-1-1", [f.verts[0], f.verts[1]]);
  assert.equal(vertical.length, 3);
  assert.ok(vertical.every((id) => id.startsWith("q-1-")));
  const horiz = faceLoop(mesh, "q-1-1", [f.verts[1], f.verts[2]]);
  assert.equal(horiz.length, 4);
  assert.ok(horiz.every((id) => id.endsWith("-1")));

  const tri = gridMesh(2, 1, true);
  const t = tri.faces[1];
  tri.faces[1] = { ...t, verts: t.verts.slice(0, 3), uvs: t.uvs.slice(0, 3), triSplit: undefined };
  const stopped = faceLoop(tri, "q-0-0", [tri.faces[0].verts[1], tri.faces[0].verts[2]]);
  assert.deepEqual(stopped, ["q-0-0"]);
  assert.deepEqual(faceLoop(tri, "q-1-0", [1, 2]), ["q-1-0"]);
});

test("computeMeshStats counts verts / edges / faces / tris / quads", async () => {
  const { computeMeshStats } = await import("../src/engine/model3d/quadOps.ts");
  const cyl = createPrimitiveNode("cylinder", { segments: 8 }).mesh!;
  const s = computeMeshStats(cyl);
  assert.equal(s.verts, 18);
  assert.equal(s.faces, 16);
  assert.equal(s.quads, 16);
  assert.equal(s.triFaces, 0);
  assert.equal(s.tris, 32);
  assert.equal(s.edges, s.verts + s.faces - 2, "Euler: V - E + F = 2");
  const cone = computeMeshStats(createPrimitiveNode("cone", { segments: 8 }).mesh!);
  assert.deepEqual([cone.triFaces, cone.quads, cone.tris], [8, 4, 16]);
});
