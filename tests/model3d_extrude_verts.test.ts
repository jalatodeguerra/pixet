import test from "node:test";
import assert from "node:assert/strict";

import {
  addVertexWithLooseEdge,
  computeFaceNormal,
  deleteSelectedElements,
  extrudeVerticesAndEdges,
  fillOrBridgeSelection,
  joinMeshNodes,
  mergeVertices,
  separateSelectedFaces,
  weldVerticesByDistance,
} from "../src/engine/model3d/meshOps.ts";
import { collectUniqueEdges } from "../src/engine/model3d/boxSelect.ts";
import { Model3DEngine, clonePolyMeshData } from "../src/engine/model3d/Model3DEngine.ts";
import { setLooseEdges } from "../src/engine/model3d/looseEdges.ts";
import { applyLastOperation } from "../src/engine/model3d/lastOperation.ts";
import { evaluateModifierStack } from "../src/engine/model3d/modifiers.ts";
import { createModifier } from "../src/engine/model3d/modifierTypes.ts";
import {
  duplicateSelectedGeometry,
  selectLinked,
  usedVertexSet,
  visibleVertexSet,
  withoutHiddenFaces,
} from "../src/engine/model3d/meshSelect.ts";
import { createPrimitiveNode, PRIMITIVE_CATALOG } from "../src/engine/model3d/primitives.ts";
import { deserializeModel3DScene, serializeModel3DScene } from "../src/engine/model3d/serialization.ts";
import type { PolyFace, PolyMeshData } from "../src/engine/model3d/types.ts";

function quad(id: string, verts: number[]): PolyFace {
  return { id, verts, uvs: [[0, 0], [16, 0], [16, 16], [0, 16]], materialId: "mat" };
}

/** One quad on the XY plane, CCW seen from +Z (normal +Z). */
function singleQuad(): PolyMeshData {
  return {
    vertices: [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0]],
    faces: [quad("q", [0, 1, 2, 3])],
  };
}

/** Counts how many faces use each undirected edge. */
function edgeUse(mesh: PolyMeshData): Map<string, number> {
  const use = new Map<string, number>();
  for (const f of mesh.faces) {
    for (let i = 0; i < f.verts.length; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % f.verts.length];
      const k = a < b ? `${a}:${b}` : `${b}:${a}`;
      use.set(k, (use.get(k) ?? 0) + 1);
    }
  }
  return use;
}

/** Every directed edge appears at most once (consistent winding) and loose edges stay in range. */
function assertValid(mesh: PolyMeshData): void {
  const directed = new Set<string>();
  for (const f of mesh.faces) {
    for (let i = 0; i < f.verts.length; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % f.verts.length];
      assert.ok(a >= 0 && a < mesh.vertices.length, "face vertex in range");
      const k = `${a}>${b}`;
      assert.ok(!directed.has(k), `directed edge ${k} used twice`);
      directed.add(k);
    }
  }
  const faceEdges = new Set(edgeUse(mesh).keys());
  const seen = new Set<string>();
  for (const [a, b] of mesh.edges ?? []) {
    assert.ok(a < b, "loose edges are normalized lo<hi");
    assert.ok(a >= 0 && b < mesh.vertices.length, "loose edge in range");
    const k = `${a}:${b}`;
    assert.ok(!seen.has(k), "loose edges are deduped");
    seen.add(k);
    assert.ok(!faceEdges.has(k), "a loose edge is not also a face edge");
  }
}

test("vertex extrude of an isolated vertex adds a duplicate joined by a loose edge", () => {
  const mesh: PolyMeshData = { vertices: [[1, 2, 3]], faces: [] };
  const res = extrudeVerticesAndEdges(mesh, "vertex", [0], [], "mat");
  assert.equal(res.mesh.vertices.length, 2);
  assert.deepEqual(res.newVertices, [1]);
  assert.deepEqual(res.mesh.vertices[1], [1, 2, 3]);
  assert.deepEqual(res.mesh.edges, [[0, 1]]);
  assert.equal(res.mesh.faces.length, 0);
  assert.equal(mesh.edges, undefined, "input is not mutated");
  assertValid(res.mesh);
});

test("vertex extrude of one corner of a face makes a loose edge, not a quad", () => {
  const res = extrudeVerticesAndEdges(singleQuad(), "vertex", [2], [], "mat");
  assert.equal(res.mesh.faces.length, 1);
  assert.deepEqual(res.mesh.edges, [[2, 4]]);
  assert.deepEqual(res.newVertices, [4]);
});

test("vertex extrude with a loose edge fully selected extrudes it as an edge (quad)", () => {
  const start = addVertexWithLooseEdge({ vertices: [[0, 0, 0]], faces: [] }, 0, [4, 0, 0]).mesh;
  const res = extrudeVerticesAndEdges(start, "vertex", [0, 1], [], "mat");
  assert.equal(res.mesh.faces.length, 1);
  assert.equal(res.mesh.faces[0].verts.length, 4);
  assert.equal(res.mesh.faces[0].materialId, "mat");
  assert.equal(res.mesh.edges, undefined, "the consumed loose edge is gone");
  assert.equal(res.newVertices.length, 2);
  assertValid(res.mesh);
});

test("edge extrude on a plane boundary edge makes a consistent, manifold quad", () => {
  const plane = singleQuad();
  const res = extrudeVerticesAndEdges(plane, "edge", [], [[0, 1]], "mat");
  assert.equal(res.mesh.faces.length, 2);
  const side = res.mesh.faces[1];
  assert.equal(res.sideFaceIds.length, 1);
  assert.equal(side.id, res.sideFaceIds[0]);
  assert.equal(side.materialId, "mat");
  assert.equal(side.uvs.length, 4);
  // Same winding as the plane: neighbouring faces traverse the shared edge in opposite directions.
  assertValid(res.mesh);
  const n0 = computeFaceNormal(res.mesh.vertices, res.mesh.faces[0]);
  // Move the new edge toward -Y (outward from the plane): the strip continues the plane's normal.
  const moved = clonePolyMeshData(res.mesh);
  for (const vi of res.newVertices) moved.vertices[vi] = [moved.vertices[vi][0], -3, 0];
  const ns = computeFaceNormal(moved.vertices, moved.faces[1]);
  assert.ok(ns[2] * n0[2] > 0.99, `extruded quad normal ${ns} should match plane normal ${n0}`);
  // Manifold: no edge is used by more than two faces; the old boundary edge is now shared by 2.
  for (const count of edgeUse(res.mesh).values()) assert.ok(count <= 2);
  assert.equal(edgeUse(res.mesh).get("0:1"), 2);
  assert.deepEqual(res.newEdges, [[4, 5]]);
  assert.equal(res.mesh.edges, undefined);
});

test("edge extrude of an edge chain duplicates shared vertices once (connected strip)", () => {
  // Three boundary edges of a quad: 0-1, 1-2, 2-3 -> 4 vertices duplicated, 3 quads.
  const res = extrudeVerticesAndEdges(singleQuad(), "edge", [], [[0, 1], [1, 2], [2, 3]], "mat");
  assert.equal(res.newVertices.length, 4);
  assert.equal(res.mesh.vertices.length, 8);
  assert.equal(res.sideFaceIds.length, 3);
  assert.equal(res.newEdges.length, 3);
  assertValid(res.mesh);
  // Strip is connected: adjacent side quads share the duplicated edge between them.
  const use = edgeUse(res.mesh);
  const shared = [...use.entries()].filter(([, c]) => c === 2).length;
  assert.equal(shared, 3 + 2, "3 old edges + 2 seams between the new quads");
  for (const c of use.values()) assert.ok(c <= 2);
});

test("a loose edge extrudes into a quad and the loose edge is consumed", () => {
  const wire = addVertexWithLooseEdge({ vertices: [[0, 0, 0]], faces: [] }, 0, [4, 0, 0]).mesh;
  const res = extrudeVerticesAndEdges(wire, "edge", [], [[0, 1]], "mat");
  assert.equal(res.mesh.faces.length, 1);
  assert.equal(res.mesh.edges, undefined);
  assert.equal(res.mesh.vertices.length, 4);
  assertValid(res.mesh);
  // A second loose edge elsewhere survives.
  const two = clonePolyMeshData(wire);
  two.vertices.push([0, 5, 0], [4, 5, 0]);
  setLooseEdges(two, [[0, 1], [2, 3]]);
  const res2 = extrudeVerticesAndEdges(two, "edge", [], [[0, 1]], "mat");
  assert.deepEqual(res2.mesh.edges, [[2, 3]]);
  assertValid(res2.mesh);
});

test("edge extrude ignores edges that do not exist", () => {
  const res = extrudeVerticesAndEdges(singleQuad(), "edge", [], [[0, 2]], "mat");
  assert.equal(res.newVertices.length, 0);
  assert.equal(res.mesh.faces.length, 1);
});

test("addVertexWithLooseEdge draws a wire outline vertex by vertex", () => {
  let mesh: PolyMeshData = { vertices: [[0, 0, 0]], faces: [] };
  let last = 0;
  for (const p of [[4, 0, 0], [4, 4, 0], [0, 4, 0]] as const) {
    const res = addVertexWithLooseEdge(mesh, last, [p[0], p[1], p[2]]);
    mesh = res.mesh;
    last = res.vertexIndex;
  }
  assert.deepEqual(mesh.edges, [[0, 1], [1, 2], [2, 3]]);
  const lone = addVertexWithLooseEdge(mesh, null, [9, 9, 9]);
  assert.equal(lone.vertexIndex, 4);
  assert.equal(lone.mesh.edges?.length, 3);
  assertValid(mesh);
});

test("collectUniqueEdges, linked select and visibility include loose edges", () => {
  const mesh = clonePolyMeshData(singleQuad());
  mesh.vertices.push([8, 0, 0], [8, 4, 0], [20, 20, 20]);
  setLooseEdges(mesh, [[1, 4], [4, 5]]);
  const edges = collectUniqueEdges(mesh).map(([a, b]) => `${a}:${b}`);
  assert.ok(edges.includes("1:4") && edges.includes("4:5"));
  assert.equal(edges.length, 4 + 2);
  const linked = selectLinked(mesh, "vertex", { vertices: [0], edges: [], faces: [] });
  assert.deepEqual(linked.vertices, [0, 1, 2, 3, 4, 5]);
  assert.ok(linked.edges.some(([a, b]) => a === 4 && b === 5));
  const vis = withoutHiddenFaces(mesh, ["q"]);
  assert.deepEqual(vis.edges, mesh.edges);
  assert.ok(usedVertexSet(vis).has(5));
  // The isolated vertex 6 is still visible/pickable.
  assert.ok(visibleVertexSet(mesh, vis).has(6));
  assert.ok(!usedVertexSet(vis).has(6));
});

test("merge / weld / delete / separate / join keep loose edges valid", () => {
  const mesh = clonePolyMeshData(singleQuad());
  mesh.vertices.push([8, 0, 0], [12, 0, 0]);
  setLooseEdges(mesh, [[1, 4], [4, 5]]);

  // Delete vertex 5: its loose edge goes, the rest stays valid and compacted.
  const del = deleteSelectedElements(mesh, "vertex", [5], [], []).mesh;
  assert.deepEqual(del.edges, [[1, 4]]);
  assert.equal(del.vertices.length, 5);
  assertValid(del);

  // Delete the face: the loose edge's vertices survive (vertex 1 & 4), unused quad corners go.
  const noFace = deleteSelectedElements(mesh, "face", [], [], ["q"]).mesh;
  assert.equal(noFace.faces.length, 0);
  assert.equal(noFace.vertices.length, 3);
  assert.deepEqual(noFace.edges, [[0, 1], [1, 2]]);
  assertValid(noFace);

  // Delete the loose edge only.
  const delEdge = deleteSelectedElements(mesh, "edge", [], [[4, 5]], []).mesh;
  assert.deepEqual(delEdge.edges, [[1, 4]]);

  // Merge 4 and 5: the edge between them collapses, 1-4 stays.
  const merged = mergeVertices(mesh, [4, 5], "center");
  assert.deepEqual(merged.edges, [[1, 4]]);
  assert.equal(merged.vertices.length, 5);
  assertValid(merged);

  // Weld by distance: coincident duplicate of vertex 5 welds, edges retarget.
  const dupMesh = clonePolyMeshData(mesh);
  dupMesh.vertices.push([12, 0, 0]);
  setLooseEdges(dupMesh, [[1, 4], [4, 5], [4, 6]]);
  const welded = weldVerticesByDistance(dupMesh, 0.01);
  assert.equal(welded.weldedCount, 1);
  assert.deepEqual(welded.mesh.edges, [[1, 4], [4, 5]]);
  assertValid(welded.mesh);

  // Separate the face: the node that keeps loose edges has valid indices.
  const node = new Model3DEngine().addNode({ kind: "mesh", mesh });
  const sep = separateSelectedFaces(node, ["q"], "part");
  assert.equal(sep.separated?.mesh?.edges, undefined);
  assert.equal(sep.separated?.mesh?.faces.length, 1);
  assert.equal(sep.remaining.mesh?.faces.length, 0);
  assert.equal(sep.remaining.mesh?.vertices.length, 3);
  assertValid(sep.remaining.mesh!);

  // Join offsets the loose edge indices of the merged-in mesh.
  const eng = new Model3DEngine();
  const a = eng.addNode({ kind: "mesh", id: "a", mesh });
  const b = eng.addNode({ kind: "mesh", id: "b", mesh });
  const joined = joinMeshNodes([a, b], "a");
  assert.equal(joined?.mesh?.vertices.length, 12);
  assert.deepEqual(joined?.mesh?.edges, [[1, 4], [4, 5], [7, 10], [10, 11]]);
  assertValid(joined!.mesh!);
});

test("compact and weld keep isolated vertices (a Single Vertex object survives no-op merges)", () => {
  const mesh: PolyMeshData = { vertices: [[0, 0, 0]], faces: [] };
  assert.equal(mergeVertices(mesh, [0], "center").vertices.length, 1);
  assert.equal(weldVerticesByDistance(mesh).mesh.vertices.length, 1);
  assert.equal(deleteSelectedElements(mesh, "face", [], [], []).mesh.vertices.length, 1);
  assert.equal(deleteSelectedElements(mesh, "vertex", [0], [], []).mesh.vertices.length, 0);
});

test("serialization round trips loose edges and loads old data without them", () => {
  const eng = new Model3DEngine();
  const mesh = clonePolyMeshData(singleQuad());
  mesh.vertices.push([8, 0, 0]);
  setLooseEdges(mesh, [[4, 1], [1, 4], [0, 99]]);
  assert.deepEqual(mesh.edges, [[1, 4]], "normalized, deduped, range checked");
  eng.addNode({ kind: "mesh", id: "m", mesh });
  const snap = serializeModel3DScene(eng.toSnapshot());
  const round = deserializeModel3DScene(JSON.parse(JSON.stringify(snap)));
  assert.deepEqual(round.nodes[0].mesh?.edges, [[1, 4]]);

  const old = JSON.parse(JSON.stringify(snap));
  delete old.nodes[0].mesh.edges;
  const loaded = deserializeModel3DScene(old);
  assert.equal(loaded.nodes[0].mesh?.edges, undefined);
  assert.equal(loaded.nodes[0].mesh?.faces.length, 1);

  const junk = JSON.parse(JSON.stringify(snap));
  junk.nodes[0].mesh.edges = [[1, 4], [3, 3], "x", [7, 1], [1, 4], null, [0, 1]];
  const sane = deserializeModel3DScene(junk).nodes[0].mesh!;
  // [0,1] is a face edge so it is dropped; [7,1] is out of range.
  assert.deepEqual(sane.edges, [[1, 4]]);
});

test("fill makes a face from 3 or 4 vertices or a closed loop of loose edges and consumes them", () => {
  let mesh: PolyMeshData = { vertices: [[0, 0, 0]], faces: [] };
  let last = 0;
  for (const p of [[4, 0, 0], [4, 4, 0], [0, 4, 0]] as const) {
    const r = addVertexWithLooseEdge(mesh, last, [p[0], p[1], p[2]]);
    mesh = r.mesh;
    last = r.vertexIndex;
  }
  // Close the loop with a fourth loose edge 3-0.
  setLooseEdges(mesh, [...(mesh.edges ?? []), [0, 3]]);
  const byEdges = fillOrBridgeSelection(mesh, "edge", [], mesh.edges!, "mat");
  assert.equal(byEdges.createdFaceIds.length, 1);
  assert.equal(byEdges.mesh.faces[0].verts.length, 4);
  assert.equal(byEdges.mesh.edges, undefined, "consumed loose edges are removed");
  assertValid(byEdges.mesh);

  const byVerts = fillOrBridgeSelection(mesh, "vertex", [0, 1, 2, 3], [], "mat");
  assert.equal(byVerts.createdFaceIds.length, 1);
  assert.equal(byVerts.mesh.edges, undefined);

  const tri = fillOrBridgeSelection(mesh, "vertex", [0, 1, 2], [], "mat");
  assert.equal(tri.mesh.faces[0].verts.length, 3);
  assert.deepEqual(tri.mesh.edges, [[2, 3], [0, 3]], "only edges the triangle uses are consumed");

  // An open chain of 3 edges is not a loop.
  const open = fillOrBridgeSelection(mesh, "edge", [], [[0, 1], [1, 2], [2, 3]], "mat");
  assert.equal(open.createdFaceIds.length, 0);
});

test("fill bridges two loose edges into a quad", () => {
  const mesh: PolyMeshData = {
    vertices: [[0, 0, 0], [4, 0, 0], [0, 4, 0], [4, 4, 0]],
    faces: [],
    edges: [[0, 1], [2, 3]],
  };
  const res = fillOrBridgeSelection(mesh, "edge", [], [[0, 1], [2, 3]], "mat");
  assert.equal(res.createdFaceIds.length, 1);
  assert.equal(res.mesh.faces[0].verts.length, 4);
  assert.equal(res.mesh.edges, undefined);
  assertValid(res.mesh);
});

test("duplicate geometry copies loose edges and isolated vertices", () => {
  const mesh: PolyMeshData = { vertices: [[0, 0, 0], [1, 0, 0], [5, 5, 5]], faces: [], edges: [[0, 1]] };
  const dup = duplicateSelectedGeometry(mesh, "vertex", { vertices: [0, 1, 2], edges: [], faces: [] });
  assert.equal(dup.mesh.vertices.length, 6);
  assert.deepEqual(dup.mesh.edges, [[0, 1], [3, 4]]);
  assert.deepEqual(dup.selection.vertices, [3, 4, 5]);
});

test("Single Vertex primitive has one vertex and no faces and extrudes into wire / quads", () => {
  assert.ok(PRIMITIVE_CATALOG.some((p) => p.kind === "vertex" && p.label === "Single Vertex"));
  const node = createPrimitiveNode("vertex");
  assert.equal(node.kind, "mesh");
  assert.equal(node.mesh?.vertices.length, 1);
  assert.equal(node.mesh?.faces.length, 0);
  assert.equal(node.name, "Single Vertex");
  // Engine round trip + extrusion from the lone vertex.
  const eng = new Model3DEngine();
  const added = eng.addNode({ kind: "mesh", mesh: node.mesh });
  const res = extrudeVerticesAndEdges(added.mesh!, "vertex", [0], [], "mat");
  assert.deepEqual(res.mesh.edges, [[0, 1]]);
  const snap = deserializeModel3DScene(JSON.parse(JSON.stringify(serializeModel3DScene(eng.toSnapshot()))));
  assert.equal(snap.nodes[0].mesh?.vertices.length, 1);
});

test("modifiers tolerate face-less and wire meshes", () => {
  const wire: PolyMeshData = { vertices: [[0, 0, 0], [4, 0, 0], [9, 9, 9]], faces: [], edges: [[0, 1]] };
  for (const type of ["mirror", "array", "subdivide", "solidify", "bevel", "triangulate"] as const) {
    const out = evaluateModifierStack(wire, [createModifier(type)], { context: "export" });
    assert.ok(Array.isArray(out.vertices));
  }
});

test("last operation re-runs a vertex / edge extrude with an offset", () => {
  const sel = { vertices: [], edges: [[0, 1] as [number, number]], faces: [] };
  const res = applyLastOperation("extrudeMove", singleQuad(), "edge", sel, { x: 0, y: -3, z: 0 });
  assert.ok(res);
  assert.equal(res!.mesh.faces.length, 2);
  assert.deepEqual(res!.selection.edges, [[4, 5]]);
  assert.deepEqual(res!.mesh.vertices[4], [0, -3, 0]);
  assert.deepEqual(res!.mesh.vertices[5], [4, -3, 0]);
  const vert = applyLastOperation(
    "extrudeMove",
    { vertices: [[0, 0, 0]], faces: [] },
    "vertex",
    { vertices: [0], edges: [], faces: [] },
    { x: 2, y: 0, z: 0 }
  );
  assert.deepEqual(vert!.mesh.vertices[1], [2, 0, 0]);
  assert.deepEqual(vert!.selection.vertices, [1]);
  assert.equal(applyLastOperation("extrudeMove", singleQuad(), "face", sel, {}), null);
});

test("mesh stats count loose edges and isolated vertices", async () => {
  const { computeMeshStats } = await import("../src/engine/model3d/quadOps.ts");
  const s = computeMeshStats({ vertices: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [5, 5, 5]], faces: [], edges: [[0, 1], [1, 2]] });
  assert.equal(s.verts, 4);
  assert.equal(s.edges, 2);
  assert.equal(s.faces, 0);
});
