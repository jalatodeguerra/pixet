import * as THREE from "three";
import type { Model3DEngine } from "../../../engine/model3d/Model3DEngine";
import { collectUniqueEdges } from "../../../engine/model3d/boxSelect";
import { mat4MulPoint } from "../../../engine/model3d/modalTransform";
import type { SnapCandidates, SnapRay } from "../../../engine/model3d/snapTargets";
import type { ModelNode, PolyMeshData, Vec2, Vec3 } from "../../../engine/model3d/types";
import { collectWorldSnapVertices } from "./sceneSync";

/** Snap candidate collection for modal grab (three-dependent glue around engine/model3d/snapTargets). */

/** Largest number of moving points considered for "Closest" in Object Mode. */
const MAX_MOVING_POINTS = 4000;

export interface SnapSet {
  cands: SnapCandidates;
  /** World positions of everything that moves (for the Closest source point). */
  moving: Vec3[];
  /** Active vertex / object origin in world space. */
  active: Vec3 | null;
}

type Camera = THREE.PerspectiveCamera | THREE.OrthographicCamera;

/** Fast world -> viewport-pixel projector (the matrices are read once). */
export function makeProjector(cam: Camera, width: number, height: number): (p: Vec3) => Vec2 | null {
  cam.updateMatrixWorld();
  const m = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements;
  return (p) => {
    const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    if (w <= 1e-9) return null;
    const x = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w;
    const y = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w;
    return [((x + 1) / 2) * width, ((1 - y) / 2) * height];
  };
}

/** World-space ray through a viewport pixel. */
export function pointerRay(cam: Camera, width: number, height: number, pointer: Vec2): SnapRay {
  const ndc = new THREE.Vector2((pointer[0] / width) * 2 - 1, -(pointer[1] / height) * 2 + 1);
  const rc = new THREE.Raycaster();
  rc.setFromCamera(ndc, cam);
  const o = rc.ray.origin;
  const d = rc.ray.direction;
  return { origin: [o.x, o.y, o.z], dir: [d.x, d.y, d.z] };
}

function worldMapper(node: ModelNode, obj: THREE.Object3D, ppu: number): (v: Vec3) => Vec3 {
  obj.updateMatrixWorld(true);
  const m = Array.from(obj.matrixWorld.elements);
  const pv = node.transform.pivot;
  return (v) => mat4MulPoint(m, [(v[0] - pv[0]) / ppu, (v[1] - pv[1]) / ppu, (v[2] - pv[2]) / ppu]);
}

/** Adds a mesh's vertices / edges / faces to the candidate lists, skipping anything touching `moving`. */
function addMesh(
  out: SnapCandidates & { vertices: Vec3[]; edges: Array<readonly [Vec3, Vec3]>; faces: Vec3[][] },
  mesh: PolyMeshData,
  toWorld: (v: Vec3) => Vec3,
  moving: ReadonlySet<number>,
  hiddenFaces: ReadonlySet<string> | null
): void {
  const faces = mesh.faces.filter((f) => !hiddenFaces?.has(f.id));
  const world = new Map<number, Vec3>();
  const w = (i: number): Vec3 => {
    let p = world.get(i);
    if (!p) {
      p = toWorld(mesh.vertices[i]);
      world.set(i, p);
    }
    return p;
  };
  const used = new Set<number>();
  for (const f of faces) {
    for (const v of f.verts) used.add(v);
    if (f.verts.some((v) => moving.has(v)) || f.verts.some((v) => !mesh.vertices[v])) continue;
    out.faces.push(f.verts.map(w));
  }
  for (const [a, b] of mesh.edges ?? []) (used.add(a), used.add(b));
  for (const v of used) if (!moving.has(v) && mesh.vertices[v]) out.vertices.push(w(v));
  for (const [a, b] of collectUniqueEdges({ faces, edges: mesh.edges })) {
    if (moving.has(a) || moving.has(b) || !mesh.vertices[a] || !mesh.vertices[b]) continue;
    out.edges.push([w(a), w(b)]);
  }
}

function emptyCands(): SnapCandidates & { vertices: Vec3[]; edges: Array<readonly [Vec3, Vec3]>; faces: Vec3[][] } {
  return { vertices: [], edges: [], faces: [] };
}

/** Edit Mode grab: the active mesh (minus the moving vertices) and every other visible mesh node. */
export function buildEditSnapSet(
  engine: Model3DEngine,
  nodeObjects: ReadonlyMap<string, THREE.Object3D>,
  activeNodeId: string,
  baseMesh: PolyMeshData,
  movingVerts: ReadonlyArray<number>,
  ppu: number
): SnapSet {
  const cands = emptyCands();
  const movingSet = new Set(movingVerts);
  const moving: Vec3[] = [];
  let active: Vec3 | null = null;
  const nonMesh = new Set<string>();
  for (const node of engine.nodes) {
    const obj = nodeObjects.get(node.id);
    if (!node.visible || !obj) continue;
    if (node.kind !== "mesh" || !node.mesh) continue;
    nonMesh.add(node.id);
    const toWorld = worldMapper(node, obj, ppu);
    if (node.id === activeNodeId) {
      for (const vi of movingVerts) {
        const v = baseMesh.vertices[vi];
        if (v) moving.push(toWorld(v));
      }
      const sel = engine.selectedVertices[node.id] ?? [];
      const act = sel.length > 0 ? baseMesh.vertices[sel[sel.length - 1]] : undefined;
      if (act) active = toWorld(act);
      addMesh(cands, baseMesh, toWorld, movingSet, new Set(engine.hiddenFaces[node.id] ?? []));
    } else {
      addMesh(cands, node.mesh, toWorld, new Set(), null);
    }
  }
  // Cuboids and other non-mesh nodes only contribute their corner vertices.
  for (const p of collectWorldSnapVertices(engine, nonMesh)) cands.vertices.push([p.x, p.y, p.z]);
  return { cands, moving, active };
}

/** Object Mode grab: every visible node that is not being moved (or parented under a moved node). */
export function buildObjectSnapSet(
  engine: Model3DEngine,
  nodeObjects: ReadonlyMap<string, THREE.Object3D>,
  movingIds: ReadonlySet<string>,
  activeId: string | null,
  ppu: number
): SnapSet {
  const cands = emptyCands();
  const moving: Vec3[] = [];
  let active: Vec3 | null = null;
  const excluded = new Set<string>();
  for (const node of engine.nodes) {
    for (let n: ModelNode | undefined = node; n; n = n.parentId ? engine.getNode(n.parentId) : undefined) {
      if (movingIds.has(n.id)) {
        excluded.add(node.id);
        break;
      }
    }
  }
  const meshIds = new Set<string>();
  for (const node of engine.nodes) {
    const obj = nodeObjects.get(node.id);
    if (!obj) continue;
    obj.updateMatrixWorld(true);
    const origin: Vec3 = [obj.matrixWorld.elements[12], obj.matrixWorld.elements[13], obj.matrixWorld.elements[14]];
    if (node.id === activeId) active = origin;
    const isMover = movingIds.has(node.id);
    if (isMover) {
      if (node.kind === "mesh" && node.mesh && moving.length < MAX_MOVING_POINTS) {
        const toWorld = worldMapper(node, obj, ppu);
        for (const v of node.mesh.vertices) moving.push(toWorld(v));
      } else {
        moving.push(origin);
      }
    }
    if (excluded.has(node.id) || !node.visible) {
      if (node.kind === "mesh") meshIds.add(node.id);
      continue;
    }
    if (node.kind === "mesh" && node.mesh) {
      meshIds.add(node.id);
      addMesh(cands, node.mesh, worldMapper(node, obj, ppu), new Set(), null);
    }
  }
  const skip = new Set([...excluded, ...meshIds]);
  for (const p of collectWorldSnapVertices(engine, skip)) cands.vertices.push([p.x, p.y, p.z]);
  return { cands, moving, active };
}
