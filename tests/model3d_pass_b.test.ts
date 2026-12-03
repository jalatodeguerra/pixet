import test from "node:test";
import assert from "node:assert/strict";

import { cavityEdges } from "../src/engine/model3d/cavity.ts";
import {
  CIRCLE_RADIUS_MAX,
  CIRCLE_RADIUS_MIN,
  circleSelectEdges,
  circleSelectFaces,
  circleSelectVertices,
  clampCircleRadius,
  pointInCircle,
  stepCircleRadius,
} from "../src/engine/model3d/circleSelect.ts";
import { boundaryLoopEdges, nonManifoldElements } from "../src/engine/model3d/meshSelect.ts";
import { convertNodeCuboidToMesh } from "../src/engine/model3d/meshOps.ts";
import {
  applyTransforms,
  localViewHiddenIds,
  nodeGeometryBounds,
  setNodeOrigin,
} from "../src/engine/model3d/objectOps.ts";
import { createPrimitiveNode } from "../src/engine/model3d/primitives.ts";
import { eulerDegToQuat, quatRotateVec3 } from "../src/engine/model3d/quatMath.ts";
import {
  isOrthographicView,
  numpadViewAction,
  projectionTogglePatch,
} from "../src/engine/model3d/studio3dViewOptions.ts";
import type { ModelNode, PolyFace, PolyMeshData, Vec3 } from "../src/engine/model3d/types.ts";

const face = (id: string, verts: number[]): PolyFace => ({
  id,
  verts,
  uvs: verts.map((): [number, number] => [0, 0]),
  materialId: "m",
});

function meshNode(id: string, mesh: PolyMeshData, patch: Partial<ModelNode> = {}): ModelNode {
  const base = createPrimitiveNode("cuboid", { id });
  return {
    ...base,
    kind: "mesh",
    cuboid: undefined,
    mesh,
    ...patch,
    transform: { ...base.transform, ...(patch.transform ?? {}) },
  };
}

/** A 2x2x2 cube spanning [0,2] on every axis, outward quads. */
function cubeMesh(): PolyMeshData {
  const node = convertNodeCuboidToMesh(
    createPrimitiveNode("cuboid", { id: "c", sizePx: [2, 2, 2] })
  );
  return node.mesh!;
}

/** Reference world position of a local vertex, following the documented transform model. */
function worldOf(nodes: ModelNode[], id: string, v: Vec3): Vec3 {
  const node = nodes.find((n) => n.id === id)!;
  const t = node.transform;
  const rel: Vec3 = [(v[0] - t.pivot[0]) * t.scale[0], (v[1] - t.pivot[1]) * t.scale[1], (v[2] - t.pivot[2]) * t.scale[2]];
  const r = quatRotateVec3(eulerDegToQuat(t.rotation), rel);
  if (!node.parentId) {
    return [r[0] + t.pivot[0] + t.position[0], r[1] + t.pivot[1] + t.position[1], r[2] + t.pivot[2] + t.position[2]];
  }
  const parent = nodes.find((n) => n.id === node.parentId)!;
  const inParentFrame: Vec3 = [
    r[0] + t.pivot[0] - parent.transform.pivot[0] + t.position[0],
    r[1] + t.pivot[1] - parent.transform.pivot[1] + t.position[1],
    r[2] + t.pivot[2] - parent.transform.pivot[2] + t.position[2],
  ];
  // Re-enter the parent as if the point were a local vertex of it: parent pivot + frame offset.
  const asParentLocal: Vec3 = [
    inParentFrame[0] + parent.transform.pivot[0],
    inParentFrame[1] + parent.transform.pivot[1],
    inParentFrame[2] + parent.transform.pivot[2],
  ];
  return worldOf(nodes, parent.id, asParentLocal);
}

function assertClose(a: Vec3, b: Vec3, msg = "", eps = 1e-4): void {
  for (let k = 0; k < 3; k++) {
    assert.ok(Math.abs(a[k] - b[k]) < eps, `${msg} axis ${k}: ${a[k]} vs ${b[k]}`);
  }
}

function snapshotWorld(nodes: ModelNode[]): Map<string, Vec3[]> {
  const out = new Map<string, Vec3[]>();
  for (const n of nodes) if (n.mesh) out.set(n.id, n.mesh.vertices.map((v) => worldOf(nodes, n.id, v)));
  return out;
}

function assertWorldUnchanged(before: Map<string, Vec3[]>, nodes: ModelNode[]): void {
  for (const [id, pts] of before) {
    const now = nodes.find((n) => n.id === id)!.mesh!.vertices.map((v) => worldOf(nodes, id, v));
    pts.forEach((p, i) => assertClose(p, now[i], `${id}[${i}]`));
  }
}

test("apply all transforms bakes rotation, scale and location into vertices", () => {
  const node = meshNode("a", cubeMesh(), {
    transform: { position: [4, 1, -2], rotation: [30, 45, 10], scale: [2, 1, 3], pivot: [1, 1, 1] },
  });
  const nodes = [node];
  const before = snapshotWorld(nodes);
  const res = applyTransforms(nodes, ["a"], "all");
  assert.equal(res.applied, 1);
  assert.deepEqual(nodes[0].transform.position, [0, 0, 0]);
  assert.deepEqual(nodes[0].transform.rotation, [0, 0, 0]);
  assert.deepEqual(nodes[0].transform.scale, [1, 1, 1]);
  assert.deepEqual(nodes[0].transform.pivot, [1, 1, 1]);
  assertWorldUnchanged(before, nodes);
});

test("apply location / rotation / scale one at a time keeps the object in place", () => {
  for (const kind of ["location", "rotation", "scale"] as const) {
    const nodes = [
      meshNode("a", cubeMesh(), {
        transform: { position: [3, -1, 2], rotation: [0, 90, 20], scale: [1, 2, 1], pivot: [0, 0, 0] },
      }),
    ];
    const before = snapshotWorld(nodes);
    applyTransforms(nodes, ["a"], kind);
    assertWorldUnchanged(before, nodes);
    const t = nodes[0].transform;
    if (kind === "location") assert.deepEqual(t.position, [0, 0, 0]);
    if (kind === "rotation") assert.deepEqual(t.rotation, [0, 0, 0]);
    if (kind === "scale") assert.deepEqual(t.scale, [1, 1, 1]);
  }
});

test("applying a parent's transform keeps nested children visually in place", () => {
  const parent = meshNode("p", cubeMesh(), {
    transform: { position: [5, 0, 1], rotation: [0, 60, 15], scale: [2, 2, 2], pivot: [1, 0, 1] },
  });
  const child = meshNode("c1", cubeMesh(), {
    parentId: "p",
    transform: { position: [1, 2, 0], rotation: [20, 10, 0], scale: [1, 0.5, 1], pivot: [3, 3, 3] },
  });
  const grand = meshNode("g1", cubeMesh(), {
    parentId: "c1",
    transform: { position: [0, 1, 1], rotation: [0, 0, 45], scale: [1, 1, 1], pivot: [0, 0, 0] },
  });
  const nodes = [parent, child, grand];
  const before = snapshotWorld(nodes);
  applyTransforms(nodes, ["p"], "all");
  assert.deepEqual(nodes[0].transform.scale, [1, 1, 1]);
  assertWorldUnchanged(before, nodes);
});

test("applying a negative scale flips the face winding", () => {
  const nodes = [meshNode("a", cubeMesh(), { transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [-1, 1, 1], pivot: [0, 0, 0] } })];
  const firstBefore = [...nodes[0].mesh!.faces[0].verts];
  applyTransforms(nodes, ["a"], "scale");
  assert.deepEqual(nodes[0].mesh!.faces[0].verts, [...firstBefore].reverse());
});

test("apply converts cuboids to meshes and skips locked nodes and groups", () => {
  const cuboid = createPrimitiveNode("cuboid", { id: "cb", sizePx: [4, 4, 4], position: [2, 0, 0] });
  cuboid.transform.position = [2, 0, 0];
  const locked = meshNode("l", cubeMesh(), { locked: true });
  const nodes: ModelNode[] = [cuboid, locked];
  const res = applyTransforms(nodes, ["cb", "l"], "location");
  assert.equal(res.converted, 1);
  assert.equal(nodes[0].kind, "mesh");
  assert.equal(res.skipped.length, 1);
  assert.deepEqual(nodes[0].transform.position, [0, 0, 0]);
});

test("applying an already clean transform does nothing", () => {
  const nodes = [meshNode("a", cubeMesh())];
  assert.equal(applyTransforms(nodes, ["a"], "all").applied, 0);
});

test("set origin to geometry and bottom center keep the geometry in place", () => {
  for (const kind of ["geometry", "bottom"] as const) {
    const nodes = [
      meshNode("a", cubeMesh(), {
        transform: { position: [1, 2, 3], rotation: [10, 40, 0], scale: [1, 3, 2], pivot: [0, 0, 0] },
      }),
    ];
    const before = snapshotWorld(nodes);
    assert.ok(setNodeOrigin(nodes[0], kind));
    assertWorldUnchanged(before, nodes);
    assert.deepEqual(nodes[0].transform.pivot, kind === "geometry" ? [0, 1, 0] : [0, 0, 0]);
  }
});

test("set origin keeps children in place (their frame follows the parent pivot)", () => {
  const parent = meshNode("p", cubeMesh(), { transform: { position: [0, 0, 0], rotation: [0, 30, 0], scale: [2, 2, 2], pivot: [0, 0, 0] } });
  const child = meshNode("c", cubeMesh(), { parentId: "p", transform: { position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], pivot: [5, 5, 5] } });
  const nodes = [parent, child];
  const before = snapshotWorld(nodes);
  setNodeOrigin(nodes[0], "geometry");
  assertWorldUnchanged(before, nodes);
});

test("geometry to origin moves the bounding-box center onto the pivot", () => {
  const node = meshNode("a", cubeMesh(), { transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], pivot: [10, 0, 0] } });
  assert.ok(setNodeOrigin(node, "geometryToOrigin"));
  const b = nodeGeometryBounds(node)!;
  assert.deepEqual([(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2], [10, 0, 0]);
  assert.deepEqual(node.transform.pivot, [10, 0, 0]);
});

test("set origin works on cuboids without converting them", () => {
  const cuboid = createPrimitiveNode("cuboid", { id: "cb", sizePx: [4, 6, 4] });
  assert.ok(setNodeOrigin(cuboid, "geometry"));
  assert.equal(cuboid.kind, "cuboid");
  assert.deepEqual(cuboid.transform.pivot, [0, 3, 0]);
  const group = createPrimitiveNode("cuboid", { id: "g" });
  group.kind = "group";
  group.cuboid = undefined;
  assert.equal(setNodeOrigin(group, "geometry"), false);
});

test("numpad views: front / right / top and Ctrl for the opposite side", () => {
  const front = numpadViewAction("Numpad1", false);
  const back = numpadViewAction("Numpad1", true);
  const right = numpadViewAction("Numpad3", false);
  const left = numpadViewAction("Numpad3", true);
  const top = numpadViewAction("Numpad7", false);
  const bottom = numpadViewAction("Numpad7", true);
  assert.ok(front?.kind === "view" && back?.kind === "view" && right?.kind === "view");
  assert.ok(left?.kind === "view" && top?.kind === "view" && bottom?.kind === "view");
  assert.deepEqual([front.preset.yawDeg, front.preset.pitchDeg], [0, 0]);
  assert.deepEqual([back.preset.yawDeg, back.preset.pitchDeg], [180, 0]);
  assert.deepEqual([right.preset.yawDeg, right.preset.pitchDeg], [90, 0]);
  assert.deepEqual([left.preset.yawDeg, left.preset.pitchDeg], [-90, 0]);
  assert.equal(top.preset.pitchDeg, 89);
  assert.equal(bottom.preset.pitchDeg, -89);
  assert.deepEqual([front.label, back.label, right.label, left.label, top.label, bottom.label], [
    "Front", "Back", "Right", "Left", "Top", "Bottom",
  ]);
});

test("numpad 5 toggles projection, / toggles local view, other keys are ignored", () => {
  assert.deepEqual(numpadViewAction("Numpad5", false), { kind: "projection" });
  assert.deepEqual(numpadViewAction("NumpadDivide", false), { kind: "localView" });
  assert.deepEqual(numpadViewAction("Slash", false), { kind: "localView" });
  assert.equal(numpadViewAction("Slash", true), null);
  assert.equal(numpadViewAction("Digit1", false), null);
  assert.equal(numpadViewAction("NumpadDecimal", false), null);
  assert.equal(isOrthographicView("perspective", 0.35), false);
  assert.equal(isOrthographicView("isometric", 0.35), true);
  assert.equal(isOrthographicView("perspective", 0), true);
  assert.equal(projectionTogglePatch(true).gridMode, "perspective");
  assert.equal(projectionTogglePatch(false).perspective, 0);
});

test("local view hides everything except the selection and its ancestors", () => {
  const nodes = [
    { id: "root", parentId: null },
    { id: "arm", parentId: "root" },
    { id: "hand", parentId: "arm" },
    { id: "leg", parentId: "root" },
    { id: "rock", parentId: null },
  ];
  assert.deepEqual([...localViewHiddenIds(nodes, ["rock"])].sort(), ["arm", "hand", "leg", "root"]);
  assert.deepEqual([...localViewHiddenIds(nodes, ["hand"])].sort(), ["leg", "rock"]);
  assert.deepEqual([...localViewHiddenIds(nodes, [])].sort(), ["arm", "hand", "leg", "rock", "root"]);
});

test("circle select: vertices, edges and faces under a brush", () => {
  const c = { x: 50, y: 50, r: 20 };
  assert.ok(pointInCircle([60, 50], c));
  assert.ok(!pointInCircle([80, 50], c));
  assert.ok(!pointInCircle(null, c));
  const projected: Array<[number, number] | null> = [[50, 50], [100, 50], [100, 100], [50, 100], null];
  assert.deepEqual(circleSelectVertices(projected, c), [0]);
  assert.deepEqual(circleSelectVertices(projected, { x: 75, y: 75, r: 40 }), [0, 1, 2, 3]);
  // The brush touches the edge 0-1 but not 2-3.
  assert.deepEqual(circleSelectEdges(projected, [[0, 1], [2, 3], [0, 4]], { x: 70, y: 60, r: 12 }), [[0, 1]]);
  const faces = [{ id: "f", verts: [0, 1, 2, 3] }, { id: "g", verts: [0, 1, 4] }];
  assert.deepEqual(circleSelectFaces(projected, faces, { x: 75, y: 75, r: 10 }), ["f"]);
  assert.deepEqual(circleSelectFaces(projected, faces, { x: 0, y: 0, r: 10 }), []);
});

test("circle radius steps stay inside the limits and always move", () => {
  assert.equal(clampCircleRadius(1), CIRCLE_RADIUS_MIN);
  assert.equal(clampCircleRadius(9999), CIRCLE_RADIUS_MAX);
  assert.equal(clampCircleRadius(Number.NaN), 40);
  let r = 40;
  const grown = stepCircleRadius(r, 1);
  assert.ok(grown > r);
  assert.ok(stepCircleRadius(grown, -1) < grown);
  r = CIRCLE_RADIUS_MIN;
  assert.equal(stepCircleRadius(r, -1), CIRCLE_RADIUS_MIN);
  assert.equal(stepCircleRadius(CIRCLE_RADIUS_MAX, 1), CIRCLE_RADIUS_MAX);
});

test("boundary loop: a closed cube has none, an opened face region has its outline", () => {
  const cube = cubeMesh();
  assert.equal(boundaryLoopEdges(cube).length, 0);
  const top = cube.faces[0].id;
  // One quad face of a closed cube: its four edges are the region boundary.
  const loop = boundaryLoopEdges(cube, [top]);
  assert.equal(loop.length, 4);
  // Two adjacent faces share an edge that is not part of the outline.
  const neighbour = cube.faces.find(
    (f) => f !== cube.faces[0] && f.verts.filter((v) => cube.faces[0].verts.includes(v)).length === 2
  )!;
  const two = boundaryLoopEdges(cube, [cube.faces[0].id, neighbour.id]);
  assert.equal(two.length, 6);
  // Remove a face: the hole is the open boundary of the whole mesh.
  const holed: PolyMeshData = { ...cube, faces: cube.faces.slice(1) };
  assert.equal(boundaryLoopEdges(holed).length, 4);
});

test("non-manifold: closed cube is clean; holes, wire edges, extra faces and loose vertices are found", () => {
  const cube = cubeMesh();
  const clean = nonManifoldElements(cube);
  assert.equal(clean.edges.length, 0);
  assert.equal(clean.vertices.length, 0);

  const holed: PolyMeshData = { ...cube, faces: cube.faces.slice(1) };
  const hole = nonManifoldElements(holed);
  assert.equal(hole.edges.length, 4);
  assert.equal(hole.vertices.length, 4);

  const wire: PolyMeshData = { vertices: [...cube.vertices, [9, 9, 9], [8, 8, 8]], faces: cube.faces, edges: [[8, 9]] };
  const withWire = nonManifoldElements(wire);
  assert.deepEqual(withWire.edges, [[8, 9]]);
  assert.deepEqual(withWire.vertices, [8, 9]);

  const lone: PolyMeshData = { vertices: [...cube.vertices, [5, 5, 5]], faces: cube.faces };
  assert.deepEqual(nonManifoldElements(lone), { edges: [], vertices: [8] });

  // An internal face glued onto a cube edge makes that edge belong to three faces.
  const fin: PolyMeshData = {
    vertices: [...cube.vertices],
    faces: [...cube.faces, face("fin", [cube.faces[0].verts[0], cube.faces[0].verts[1], cube.faces[1].verts[2]])],
  };
  assert.ok(nonManifoldElements(fin).edges.length > 0);
});

test("cavity edges: cube edges are convex, an inside corner is concave, flat splits are ignored", () => {
  const cube = cubeMesh();
  const edges = cavityEdges(cube);
  assert.equal(edges.length, 12);
  assert.ok(edges.every((e) => e.convex && Math.abs(e.angleDeg - 90) < 1e-6));

  // Flip every winding: the shared faces now fold the other way (concave).
  const inside: PolyMeshData = {
    ...cube,
    faces: cube.faces.map((f) => ({ ...f, verts: [...f.verts].reverse() })),
  };
  // Reversed winding flips normals but the centroid test is on geometry, so edges stay convex
  // for a closed solid; check that a genuine L-shaped fold reads concave instead.
  assert.equal(cavityEdges(inside).length, 12);
  const fold: PolyMeshData = {
    vertices: [[0, 0, 0], [2, 0, 0], [2, 0, 2], [0, 0, 2], [0, 2, 0], [2, 2, 0]],
    // Floor facing up (+Y) and a wall at z = 0 facing +Z (into the room): an inside corner.
    faces: [face("floor", [0, 3, 2, 1]), face("wall", [0, 1, 5, 4])],
  };
  const corner = cavityEdges(fold);
  assert.equal(corner.length, 1);
  assert.equal(corner[0].convex, false);
  const flat: PolyMeshData = {
    vertices: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 0, 1], [1, 0, 1], [2, 0, 1]],
    faces: [face("a", [0, 3, 4, 1]), face("b", [1, 4, 5, 2])],
  };
  assert.equal(cavityEdges(flat).length, 0);
});
