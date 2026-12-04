import { DEFAULT_MODEL3D_MATERIAL_ID, type Model3DEngine } from "./Model3DEngine.ts";
import { polygonNormal, polygonToFaces, type PolyCorner } from "./polyFaces.ts";
import { trisToQuads } from "./quadOps.ts";
import { quatToEulerDeg } from "./quatMath.ts";
import type { ModelMaterial, ModelNode, PolyFace, PolyMeshData, Quat, Transform3D, Vec2, Vec3 } from "./types.ts";

/**
 * Neutral, format-independent description of an imported 3D file (glTF / GLB / OBJ). The
 * format adapters (objParser.ts, three/modelImporter.ts) produce an `ImportedScene`;
 * `importSceneIntoEngine` turns it into Pixet nodes. Positions are in meters; no three / React
 * imports live here so everything is unit-testable.
 */

export interface ImportedTransform {
  position: Vec3; // meters, relative to the parent
  quaternion: Quat; // [x, y, z, w]
  scale: Vec3;
}

export interface ImportedPolygon {
  /** Indices into `ImportedMesh.positions` (3 or more). */
  pos: number[];
  /** Per-corner indices into `ImportedMesh.uvs`; absent when the polygon has no UVs. */
  uv?: number[];
  /** Per-corner indices into `ImportedMesh.normals`; absent when the polygon has no normals. */
  nrm?: number[];
  /** Index into `ImportedScene.materials`, or -1 for Pixet's default material. */
  material: number;
  /** Explicit smooth-shading flag (OBJ `s` groups). When undefined it is detected from normals. */
  smooth?: boolean;
}

export interface ImportedMesh {
  positions: Vec3[];
  uvs: Vec2[];
  normals: Vec3[];
  polygons: ImportedPolygon[];
}

export interface ImportedNode {
  name: string;
  /** Index into `ImportedScene.nodes`, or null for a root. */
  parent: number | null;
  transform?: Partial<ImportedTransform>;
  mesh?: ImportedMesh;
}

export interface ImportedTexture {
  width: number;
  height: number;
  /** PNG, as a raw base64 string or a data: URL. */
  pngBase64: string;
}

export interface ImportedMaterial {
  name: string;
  texture?: ImportedTexture;
  doubleSided?: boolean;
  alphaTest?: number;
}

export interface ImportedScene {
  nodes: ImportedNode[];
  materials: ImportedMaterial[];
  /** glTF UVs start at the top-left of the image, OBJ UVs at the bottom-left. */
  uvOrigin: "top-left" | "bottom-left";
  /** Things the importer skipped (skins, animations, ...), shown to the user. */
  warnings: string[];
}

export type ImportScalePreset = "16px_1m" | "1px_1m" | "custom";

export interface ModelImportOptions {
  /** Mirrors ExportScalePreset: "16px_1m" = engine.pixelsPerUnit pixels per meter. */
  scalePreset: ImportScalePreset;
  /** Meters per pixel when `scalePreset === "custom"`. */
  metersPerPixel?: number;
  /** Join adjacent triangle pairs into quads (Tris to Quads) after welding. Default true. */
  recombineQuads: boolean;
  /** Texture size used for UVs of materials without a texture (the Draw canvas). */
  defaultTexSize: { width: number; height: number };
}

export const DEFAULT_IMPORT_OPTIONS: ModelImportOptions = {
  scalePreset: "16px_1m",
  recombineQuads: true,
  defaultTexSize: { width: 16, height: 16 },
};

/** Pixels per meter for an import, using the same presets as the exporter. */
export function resolveImportPpu(
  options: Pick<ModelImportOptions, "scalePreset" | "metersPerPixel">,
  enginePpu: number
): number {
  if (options.scalePreset === "1px_1m") return 1;
  if (options.scalePreset === "custom") {
    const mpp = options.metersPerPixel;
    if (mpp !== undefined && Number.isFinite(mpp) && mpp > 0) return 1 / mpp;
  }
  return Math.max(1, enginePpu);
}

/** Positions closer than this many pixels are welded into one vertex. */
const WELD_EPS_PX = 1e-3;
const SMOOTH_DOT = 0.9995;

export interface ConvertedNode {
  /** Index into the source scene's node list. */
  source: number;
  name: string;
  parent: number | null;
  kind: "group" | "mesh";
  transform: Transform3D;
  mesh?: PolyMeshData;
}

export interface MeshConvertStats {
  /** Faces dropped because they collapsed to fewer than 3 distinct vertices. */
  droppedPolygons: number;
  /** Faces without UVs. */
  missingUvPolygons: number;
  mergedQuads: number;
}

function weldKey(p: Vec3): string {
  return `${Math.round(p[0] / WELD_EPS_PX)},${Math.round(p[1] / WELD_EPS_PX)},${Math.round(p[2] / WELD_EPS_PX)}`;
}

function isSmoothByNormals(
  poly: ImportedPolygon,
  mesh: ImportedMesh,
  pts: ReadonlyArray<Vec3>
): boolean {
  if (!poly.nrm || poly.nrm.length !== pts.length) return false;
  const fn = polygonNormal(pts);
  const fl = Math.hypot(fn[0], fn[1], fn[2]);
  if (fl < 1e-12) return false;
  for (const ni of poly.nrm) {
    const n = mesh.normals[ni];
    if (!n) return false;
    const nl = Math.hypot(n[0], n[1], n[2]);
    if (nl < 1e-12) continue;
    const d = (n[0] * fn[0] + n[1] * fn[1] + n[2] * fn[2]) / (nl * fl);
    if (d < SMOOTH_DOT) return true;
  }
  return false;
}

/** Welds vertices, splits n-gons, detects smooth shading and recombines triangle pairs. */
export function convertImportedMesh(
  mesh: ImportedMesh,
  ctx: {
    ppu: number;
    uvOrigin: ImportedScene["uvOrigin"];
    /** Pixel size of each scene material's texture (index -1 = default). */
    texSizeOf: (material: number) => { width: number; height: number };
    materialIdOf: (material: number) => string;
    recombineQuads: boolean;
  }
): { mesh: PolyMeshData; stats: MeshConvertStats } {
  const vertices: Vec3[] = [];
  const weld = new Map<string, number>();
  const remap = new Map<number, number>();
  const vertexOf = (src: number): number => {
    const known = remap.get(src);
    if (known !== undefined) return known;
    const p = mesh.positions[src];
    const px: Vec3 = [p[0] * ctx.ppu, p[1] * ctx.ppu, p[2] * ctx.ppu];
    const key = weldKey(px);
    let idx = weld.get(key);
    if (idx === undefined) {
      idx = vertices.length;
      vertices.push(px);
      weld.set(key, idx);
    }
    remap.set(src, idx);
    return idx;
  };

  const faces: PolyFace[] = [];
  const stats: MeshConvertStats = { droppedPolygons: 0, missingUvPolygons: 0, mergedQuads: 0 };
  let seq = 0;
  const allocId = (): string => `f${++seq}`;

  for (const poly of mesh.polygons) {
    if (poly.pos.length < 3 || poly.pos.some((i) => !mesh.positions[i])) {
      stats.droppedPolygons++;
      continue;
    }
    const size = ctx.texSizeOf(poly.material);
    const w = Math.max(1, size.width);
    const h = Math.max(1, size.height);
    let hasUv = !!poly.uv && poly.uv.length === poly.pos.length;
    const corners: PolyCorner[] = poly.pos.map((pi, k) => {
      let uv: Vec2 = [0, 0];
      const uvSrc = hasUv ? mesh.uvs[(poly.uv as number[])[k]] : undefined;
      if (uvSrc) {
        const v = ctx.uvOrigin === "bottom-left" ? 1 - uvSrc[1] : uvSrc[1];
        uv = [uvSrc[0] * w, v * h];
      } else {
        hasUv = false;
      }
      return { v: vertexOf(pi), uv };
    });
    if (!hasUv) stats.missingUvPolygons++;
    const pts = poly.pos.map((i) => {
      const p = mesh.positions[i];
      return [p[0], p[1], p[2]] as Vec3;
    });
    const smooth = poly.smooth ?? isSmoothByNormals(poly, mesh, pts);
    const made = polygonToFaces(
      corners,
      vertices,
      { materialId: ctx.materialIdOf(poly.material), flatShading: !smooth },
      allocId(),
      allocId
    );
    if (made.length === 0) stats.droppedPolygons++;
    faces.push(...made);
  }

  let out: PolyMeshData = { vertices, faces };
  if (ctx.recombineQuads && faces.some((f) => f.verts.length === 3)) {
    const res = trisToQuads(out, null);
    out = res.mesh;
    stats.mergedQuads = res.mergedCount;
  }
  return { mesh: out, stats };
}

export interface ConvertedScene {
  nodes: ConvertedNode[];
  stats: MeshConvertStats & { meshNodes: number; groupNodes: number; faces: number; vertices: number };
}

/** Converts every scene node; `materialIdOf` maps scene material indices to Pixet material ids. */
export function convertImportedScene(
  scene: ImportedScene,
  options: ModelImportOptions,
  enginePpu: number,
  materialIdOf: (material: number) => string
): ConvertedScene {
  const ppu = resolveImportPpu(options, enginePpu);
  const texSizeOf = (m: number): { width: number; height: number } => {
    const tex = m >= 0 ? scene.materials[m]?.texture : undefined;
    return tex ? { width: tex.width, height: tex.height } : options.defaultTexSize;
  };
  const stats = {
    droppedPolygons: 0,
    missingUvPolygons: 0,
    mergedQuads: 0,
    meshNodes: 0,
    groupNodes: 0,
    faces: 0,
    vertices: 0,
  };
  const nodes: ConvertedNode[] = scene.nodes.map((n, i) => {
    const t = n.transform;
    const q: Quat = t?.quaternion ?? [0, 0, 0, 1];
    const transform: Transform3D = {
      position: [
        (t?.position?.[0] ?? 0) * ppu,
        (t?.position?.[1] ?? 0) * ppu,
        (t?.position?.[2] ?? 0) * ppu,
      ],
      rotation: quatToEulerDeg(q).map((d) => Math.round(d * 1e4) / 1e4) as Vec3,
      scale: [t?.scale?.[0] ?? 1, t?.scale?.[1] ?? 1, t?.scale?.[2] ?? 1],
      pivot: [0, 0, 0],
    };
    const base = { source: i, name: n.name, parent: n.parent, transform };
    if (!n.mesh) {
      stats.groupNodes++;
      return { ...base, kind: "group" as const };
    }
    const res = convertImportedMesh(n.mesh, {
      ppu,
      uvOrigin: scene.uvOrigin,
      texSizeOf,
      materialIdOf,
      recombineQuads: options.recombineQuads,
    });
    stats.meshNodes++;
    stats.droppedPolygons += res.stats.droppedPolygons;
    stats.missingUvPolygons += res.stats.missingUvPolygons;
    stats.mergedQuads += res.stats.mergedQuads;
    stats.faces += res.mesh.faces.length;
    stats.vertices += res.mesh.vertices.length;
    return { ...base, kind: "mesh" as const, mesh: res.mesh };
  });
  return { nodes, stats };
}

export interface ImportResult {
  /** Engine ids of every created node, parents before children. */
  nodeIds: string[];
  /** Engine ids of the created nodes without an imported parent. */
  rootIds: string[];
  materialIds: string[];
  warnings: string[];
  stats: ConvertedScene["stats"];
}

function materialDef(m: ImportedMaterial): Omit<ModelMaterial, "id"> {
  return {
    name: m.name,
    source: m.texture
      ? { kind: "embedded", width: m.texture.width, height: m.texture.height, pngBase64: m.texture.pngBase64 }
      : { kind: "draw-canvas" },
    doubleSided: m.doubleSided ?? false,
    alphaTest: m.alphaTest ?? 0.5,
    usePbrMaps: false,
  };
}

/**
 * Adds the scene's materials and nodes to `engine` (additively) and selects the new roots.
 * Callers wrap this in `mutateModel3D` so the whole import is one undo step.
 */
export function importSceneIntoEngine(
  engine: Model3DEngine,
  scene: ImportedScene,
  options: ModelImportOptions
): ImportResult {
  const materialIds: string[] = scene.materials.map((m) => engine.addMaterial(materialDef(m)).id);
  const fallback = engine.materials[0]?.id ?? DEFAULT_MODEL3D_MATERIAL_ID;
  const materialIdOf = (m: number): string => (m >= 0 ? (materialIds[m] ?? fallback) : fallback);

  const converted = convertImportedScene(scene, options, engine.pixelsPerUnit, materialIdOf);

  const created = new Map<number, ModelNode>();
  const order: number[] = [];
  const visiting = new Set<number>();
  const visit = (i: number): void => {
    if (created.has(i) || visiting.has(i)) return;
    visiting.add(i);
    const parent = converted.nodes[i].parent;
    if (parent !== null && parent >= 0 && parent < converted.nodes.length) visit(parent);
    order.push(i);
  };
  converted.nodes.forEach((_, i) => visit(i));

  const rootIds: string[] = [];
  for (const i of order) {
    const n = converted.nodes[i];
    const parentNode = n.parent !== null ? created.get(n.parent) : undefined;
    const node = engine.addNode({
      kind: n.kind,
      name: n.name || (n.kind === "mesh" ? "Mesh" : "Group"),
      parentId: parentNode?.id ?? null,
      transform: n.transform,
      mesh: n.mesh,
    });
    created.set(i, node);
    if (!parentNode) rootIds.push(node.id);
  }
  const nodeIds = order.map((i) => (created.get(i) as ModelNode).id);
  const firstMesh = order.find((i) => converted.nodes[i].kind === "mesh");
  const active = firstMesh !== undefined ? (created.get(firstMesh) as ModelNode).id : (rootIds[0] ?? null);
  if (rootIds.length > 0) engine.selectNodes(rootIds, active);

  return { nodeIds, rootIds, materialIds, warnings: [...scene.warnings], stats: converted.stats };
}
