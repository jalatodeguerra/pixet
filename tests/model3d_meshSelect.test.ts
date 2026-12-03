import test from "node:test";
import assert from "node:assert/strict";

import {
  duplicateSelectedGeometry,
  facesToHide,
  growSelection,
  selectLinked,
  shortestEdgePath,
  shortestFacePath,
  shortestVertexPath,
  shrinkSelection,
  usedVertexSet,
  withoutHiddenFaces,
} from "../src/engine/model3d/meshSelect.ts";
import { applyLastOperation, LAST_OP_FIELDS } from "../src/engine/model3d/lastOperation.ts";
import { Model3DEngine } from "../src/engine/model3d/Model3DEngine.ts";
import type { PolyFace, PolyMeshData } from "../src/engine/model3d/types.ts";

function quad(id: string, verts: number[]): PolyFace {
  return {
    id,
    verts,
    uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
    materialId: "mat",
  };
}

/** 3x3 grid of quads on the XY plane (4x4 vertices, spacing 1) + a detached quad island. */
function gridMesh(): PolyMeshData {
  const vertices: PolyMeshData["vertices"] = [];
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) vertices.push([x, y, 0]);
  const faces: PolyFace[] = [];
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 3; x++) {
      const i = y * 4 + x;
      faces.push(quad(`f${x}${y}`, [i, i + 1, i + 5, i + 4]));
    }
  }
  const base = vertices.length;
  vertices.push([10, 0, 0], [11, 0, 0], [11, 1, 0], [10, 1, 0]);
  faces.push(quad("island", [base, base + 1, base + 2, base + 3]));
  return { vertices, faces };
}

test("shortestVertexPath follows the edge graph and prefers the shorter route", () => {
  const mesh = gridMesh();
  const path = shortestVertexPath(mesh, 0, 3);
  assert.deepEqual(path, [0, 1, 2, 3]);
  const diag = shortestVertexPath(mesh, 0, 15);
  assert.ok(diag);
  assert.equal(diag!.length, 7); // 6 unit edges, no diagonal edges exist
  assert.deepEqual(shortestVertexPath(mesh, 5, 5), [5]);
});

test("shortestVertexPath weights by length: more hops beat fewer but far hops", () => {
  // Route A: 0-1-2-3 along the X axis (length 3, three hops). Route B: 0-4-3 via a far vertex (two hops).
  const seg = (id: string, a: number, b: number): PolyFace => quad(id, [a, b, b, b]);
  const mesh: PolyMeshData = {
    vertices: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0], [1.5, 10, 0]],
    faces: [seg("a", 0, 1), seg("b", 1, 2), seg("c", 2, 3), seg("d", 0, 4), seg("e", 4, 3)],
  };
  assert.deepEqual(shortestVertexPath(mesh, 0, 3), [0, 1, 2, 3]);
});

test("shortestVertexPath returns null across disconnected islands", () => {
  const mesh = gridMesh();
  assert.equal(shortestVertexPath(mesh, 0, 16), null);
});

test("shortestEdgePath includes both end edges and the connecting run", () => {
  const mesh = gridMesh();
  const path = shortestEdgePath(mesh, [0, 1], [2, 3]);
  assert.ok(path);
  const keys = path!.map(([a, b]) => `${a}:${b}`).sort();
  assert.deepEqual(keys, ["0:1", "1:2", "2:3"]);
  assert.equal(shortestEdgePath(mesh, [0, 1], [16, 17]), null);
});

test("shortestFacePath walks shared edges", () => {
  const mesh = gridMesh();
  assert.deepEqual(shortestFacePath(mesh, "f00", "f20"), ["f00", "f10", "f20"]);
  assert.equal(shortestFacePath(mesh, "f00", "island"), null);
  assert.deepEqual(shortestFacePath(mesh, "f11", "f11"), ["f11"]);
});

test("selectLinked selects the whole connected island only", () => {
  const mesh = gridMesh();
  const res = selectLinked(mesh, "face", { vertices: [], edges: [], faces: ["f11"] });
  assert.equal(res.faces.length, 9);
  assert.ok(!res.faces.includes("island"));
  assert.equal(res.vertices.length, 16);
  const isl = selectLinked(mesh, "vertex", { vertices: [16], edges: [], faces: [] });
  assert.deepEqual(isl.faces, ["island"]);
  assert.deepEqual(isl.vertices, [16, 17, 18, 19]);
});

test("grow then shrink a face selection returns to the original", () => {
  const mesh = gridMesh();
  const start = { vertices: [], edges: [], faces: ["f00"] };
  const grown = growSelection(mesh, "face", start);
  assert.deepEqual([...grown.faces].sort(), ["f00", "f01", "f10", "f11"]);
  const shrunk = shrinkSelection(mesh, "face", grown);
  assert.deepEqual(shrunk.faces, ["f00"]);
});

test("grow / shrink vertices and edges", () => {
  const mesh = gridMesh();
  const v = growSelection(mesh, "vertex", { vertices: [5], edges: [], faces: [] });
  assert.deepEqual(v.vertices, [1, 4, 5, 6, 9]);
  assert.deepEqual(shrinkSelection(mesh, "vertex", v).vertices, [5]);
  const e = growSelection(mesh, "edge", { vertices: [], edges: [[5, 6]], faces: [] });
  assert.ok(e.edges.length > 1);
  assert.deepEqual(shrinkSelection(mesh, "edge", e).edges, [[5, 6]]);
});

test("facesToHide: hide selected vs hide unselected, per granularity", () => {
  const mesh = gridMesh();
  assert.deepEqual(
    facesToHide(mesh, "face", { vertices: [], edges: [], faces: ["f00", "f01"] }, false),
    ["f00", "f01"]
  );
  const unsel = facesToHide(mesh, "face", { vertices: [], edges: [], faces: ["f00"] }, true);
  assert.equal(unsel.length, 9);
  assert.ok(!unsel.includes("f00"));
  // vertex 0 touches only f00
  assert.deepEqual(facesToHide(mesh, "vertex", { vertices: [0], edges: [], faces: [] }, false), ["f00"]);
  // keeping all four corners of f00 keeps f00 visible when hiding unselected
  const keep = facesToHide(mesh, "vertex", { vertices: [0, 1, 4, 5], edges: [], faces: [] }, true);
  assert.ok(!keep.includes("f00"));
  assert.equal(keep.length, 9);
  // edge mode: only faces touching the edge hide
  assert.deepEqual(facesToHide(mesh, "edge", { vertices: [], edges: [[0, 1]], faces: [] }, false), ["f00"]);
});

test("withoutHiddenFaces drops faces but keeps vertex indices stable", () => {
  const mesh = gridMesh();
  const vis = withoutHiddenFaces(mesh, ["f00", "island"]);
  assert.equal(vis.faces.length, 8);
  assert.equal(vis.vertices, mesh.vertices);
  assert.equal(withoutHiddenFaces(mesh, undefined), mesh);
  assert.equal(withoutHiddenFaces(mesh, []), mesh);
  const used = usedVertexSet(vis);
  assert.ok(!used.has(16));
  assert.ok(used.has(5));
  assert.ok(!used.has(0));
});

test("duplicateSelectedGeometry copies faces onto new vertices and selects the copy", () => {
  const mesh = gridMesh();
  const res = duplicateSelectedGeometry(mesh, "face", { vertices: [], edges: [], faces: ["f00"] });
  assert.equal(res.faceCount, 1);
  assert.equal(res.mesh.faces.length, mesh.faces.length + 1);
  assert.equal(res.mesh.vertices.length, mesh.vertices.length + 4);
  assert.deepEqual(res.selection.faces, ["f00-dup"]);
  assert.equal(res.selection.vertices.length, 4);
  assert.equal(res.selection.edges.length, 4);
  const copy = res.mesh.faces.find((f) => f.id === "f00-dup")!;
  assert.ok(copy.verts.every((v) => v >= mesh.vertices.length));
  // original untouched
  assert.equal(mesh.faces.length, 10);
  const none = duplicateSelectedGeometry(mesh, "vertex", { vertices: [0], edges: [], faces: [] });
  assert.equal(none.faceCount, 0);
  const viaVerts = duplicateSelectedGeometry(mesh, "vertex", { vertices: [0, 1, 4, 5], edges: [], faces: [] });
  assert.equal(viaVerts.faceCount, 1);
});

test("hiddenFaces is transient engine state: cleared leaving Edit Mode, never in snapshots", () => {
  const eng = new Model3DEngine();
  eng.setSelectionGranularity("face");
  eng.hiddenFaces["n1"] = ["f00"];
  assert.ok(!JSON.stringify(eng.toSnapshot()).includes("hiddenFaces"));
  eng.setSelectionGranularity("object");
  assert.deepEqual(eng.hiddenFaces, {});
});

test("applyLastOperation re-runs extrude / inset / bevel with new parameters", () => {
  const mesh = gridMesh();
  const sel = { vertices: [], edges: [], faces: ["f11"] };
  const a = applyLastOperation("extrude", mesh, "face", sel, { distance: 2 });
  const b = applyLastOperation("extrude", mesh, "face", sel, { distance: 5 });
  assert.ok(a && b);
  assert.equal(a!.mesh.vertices.length, b!.mesh.vertices.length);
  const zA = Math.max(...a!.mesh.vertices.map((v) => Math.abs(v[2])));
  const zB = Math.max(...b!.mesh.vertices.map((v) => Math.abs(v[2])));
  assert.ok(zB > zA);
  assert.equal(a!.granularity, "face");

  const inset = applyLastOperation("inset", mesh, "face", sel, { thickness: 0.2, depth: 0 });
  assert.ok(inset);
  assert.ok(inset!.mesh.faces.length > mesh.faces.length);
  assert.ok(inset!.selection.faces.length > 0);

  const bev = applyLastOperation("bevel", mesh, "edge", { vertices: [], edges: [[5, 6]], faces: [] }, { width: 0.2 });
  assert.equal(applyLastOperation("bevel", mesh, "face", sel, { width: 0.2 }), null);
  assert.ok(bev === null || bev.granularity === "face");
  assert.deepEqual(Object.keys(LAST_OP_FIELDS).sort(), ["bevel", "cubeProject", "extrude", "extrudeIndividual", "extrudeMove", "extrudeNormals", "inset", "loopCut", "mergeByDistance", "seamUnwrap", "shrinkFatten", "smartUv", "spin", "trisToQuads"]);
});

test("applyLastOperation re-runs a loop cut with new cuts and factor", () => {
  const mesh: PolyMeshData = {
    vertices: [[0, 0, 0], [10, 0, 0], [20, 0, 0], [0, 10, 0], [10, 10, 0], [20, 10, 0]],
    faces: [
      { id: "a", verts: [0, 1, 4, 3], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], materialId: "m" },
      { id: "b", verts: [1, 2, 5, 4], uvs: [[1, 0], [2, 0], [2, 1], [1, 1]], materialId: "m" },
    ],
  };
  const sel = { vertices: [], edges: [[1, 4] as [number, number]], faces: [] };
  const res = applyLastOperation("loopCut", mesh, "edge", sel, { cuts: 3, factor: 0 });
  assert.ok(res);
  assert.equal(res.mesh.faces.length, 2 + 2 * 3);
  assert.equal(res.selection.edges.length, 6);
  const slid = applyLastOperation("loopCut", mesh, "edge", sel, { cuts: 1, factor: 0.5 });
  assert.ok(slid);
  assert.equal(applyLastOperation("loopCut", mesh, "edge", { vertices: [], edges: [], faces: [] }, { cuts: 1 }), null);
});
