import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { parseMtl, parseObj, type MtlEntry } from "../../../engine/model3d/objParser";
import type {
  ImportedMaterial,
  ImportedMesh,
  ImportedNode,
  ImportedPolygon,
  ImportedScene,
  ImportedTexture,
} from "../../../engine/model3d/modelImport";
import type { Quat, Vec2, Vec3 } from "../../../engine/model3d/types";

/**
 * Thin, browser-only adapters that turn selected files into the neutral `ImportedScene`
 * (see engine/model3d/modelImport.ts). glTF / GLB go through three's GLTFLoader and are walked
 * into nodes; OBJ goes through the pure text parser, with optional .mtl / texture files picked
 * alongside it.
 */

export type ModelImportKind = "glb" | "gltf" | "obj";

export const MODEL_IMPORT_ACCEPT = ".glb,.gltf,.obj,.mtl,.bin,.png,.jpg,.jpeg";

function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1).toLowerCase() : "";
}

function baseOf(path: string): string {
  const clean = decodeURIComponent(path.split("?")[0]).replace(/\\/g, "/");
  return clean.slice(clean.lastIndexOf("/") + 1);
}

/** The model file among a selection (first .glb, .gltf or .obj), or null. */
export function findModelFile(files: readonly File[]): { file: File; kind: ModelImportKind } | null {
  for (const kind of ["glb", "gltf", "obj"] as const) {
    const file = files.find((f) => extOf(f.name) === kind);
    if (file) return { file, kind };
  }
  return null;
}

function fileIndex(files: readonly File[]): Map<string, File> {
  const map = new Map<string, File>();
  for (const f of files) map.set(f.name.toLowerCase(), f);
  return map;
}

// ---------------------------------------------------------------------------
// Image helpers
// ---------------------------------------------------------------------------

type DrawableImage = CanvasImageSource & { width: number; height: number };

function imageToTexture(img: DrawableImage): ImportedTexture | null {
  const w = Math.max(1, Math.round(img.width));
  const h = Math.max(1, Math.round(img.height));
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1) return null;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  return { width: w, height: h, pngBase64: canvas.toDataURL("image/png") };
}

function solidColorTexture(css: string): ImportedTexture | null {
  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 16, 16);
  return { width: 16, height: 16, pngBase64: canvas.toDataURL("image/png") };
}

async function fileToTexture(file: File): Promise<ImportedTexture | null> {
  const bitmap = await createImageBitmap(file);
  try {
    return imageToTexture(bitmap);
  } finally {
    bitmap.close();
  }
}

function isNearWhite(r: number, g: number, b: number): boolean {
  return r > 0.97 && g > 0.97 && b > 0.97;
}

// ---------------------------------------------------------------------------
// OBJ
// ---------------------------------------------------------------------------

async function loadObj(files: readonly File[], objFile: File): Promise<ImportedScene> {
  const { scene, mtllibs } = parseObj(await objFile.text(), objFile.name.replace(/\.obj$/i, ""));
  const index = fileIndex(files);
  const mtl = new Map<string, MtlEntry>();
  for (const lib of mtllibs) {
    const f = index.get(baseOf(lib).toLowerCase());
    if (f) for (const [k, v] of parseMtl(await f.text())) mtl.set(k, v);
  }
  if (scene.materials.length > 0 && mtl.size === 0) {
    scene.warnings.push(
      mtllibs.length > 0
        ? `Material library ${mtllibs.join(", ")} was not selected; materials come in without colors or textures.`
        : "No .mtl file; materials come in without colors or textures."
    );
  }
  for (const mat of scene.materials) {
    const entry = mtl.get(mat.name);
    if (!entry) continue;
    if (entry.mapKd) {
      const img = index.get(baseOf(entry.mapKd).toLowerCase());
      if (img) {
        try {
          const tex = await fileToTexture(img);
          if (tex) mat.texture = tex;
        } catch {
          scene.warnings.push(`Could not decode texture ${img.name}.`);
        }
      } else {
        scene.warnings.push(`Texture ${entry.mapKd} was not selected.`);
      }
    }
    if (!mat.texture && entry.color && !isNearWhite(entry.color[0], entry.color[1], entry.color[2])) {
      const c = entry.color.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255));
      const tex = solidColorTexture(`rgb(${c[0]}, ${c[1]}, ${c[2]})`);
      if (tex) mat.texture = tex;
    }
    if (entry.alpha !== undefined && entry.alpha < 1) mat.doubleSided = true;
  }
  return scene;
}

// ---------------------------------------------------------------------------
// glTF / GLB
// ---------------------------------------------------------------------------

interface GltfWalkState {
  nodes: ImportedNode[];
  materials: ImportedMaterial[];
  materialIndex: Map<string, number>;
  warnings: Set<string>;
  parser: GLTF["parser"];
}

function materialOf(mat: THREE.Material | undefined, st: GltfWalkState): number {
  if (!mat) return -1;
  const known = st.materialIndex.get(mat.uuid);
  if (known !== undefined) return known;
  const index = st.materials.length;
  const out: ImportedMaterial = {
    name: mat.name || `Material ${index + 1}`,
    doubleSided: mat.side === THREE.DoubleSide,
  };
  if (mat.alphaTest > 0) out.alphaTest = mat.alphaTest;
  const std = mat as THREE.MeshStandardMaterial;
  const image = std.map?.image as DrawableImage | undefined | null;
  if (image) {
    const tex = imageToTexture(image);
    if (tex) out.texture = tex;
  }
  if (!out.texture && std.color && !isNearWhite(std.color.r, std.color.g, std.color.b)) {
    const tex = solidColorTexture(`#${std.color.getHexString(THREE.SRGBColorSpace)}`);
    if (tex) out.texture = tex;
  }
  st.materials.push(out);
  st.materialIndex.set(mat.uuid, index);
  return index;
}

function appendGeometry(
  into: ImportedMesh,
  geo: THREE.BufferGeometry,
  mats: THREE.Material | THREE.Material[],
  st: GltfWalkState
): void {
  const pos = geo.getAttribute("position");
  if (!pos) return;
  const uv = geo.getAttribute("uv");
  const nrm = geo.getAttribute("normal");
  const baseP = into.positions.length;
  const baseU = into.uvs.length;
  const baseN = into.normals.length;
  for (let i = 0; i < pos.count; i++) into.positions.push([pos.getX(i), pos.getY(i), pos.getZ(i)] as Vec3);
  if (uv) for (let i = 0; i < uv.count; i++) into.uvs.push([uv.getX(i), uv.getY(i)] as Vec2);
  if (nrm) for (let i = 0; i < nrm.count; i++) into.normals.push([nrm.getX(i), nrm.getY(i), nrm.getZ(i)] as Vec3);

  const index = geo.getIndex();
  const total = index ? index.count : pos.count;
  const at = (k: number): number => (index ? index.getX(k) : k);
  const ranges: Array<{ start: number; count: number; material: number }> = [];
  if (Array.isArray(mats)) {
    const groups = geo.groups.length > 0 ? geo.groups : [{ start: 0, count: total, materialIndex: 0 }];
    for (const g of groups) {
      ranges.push({
        start: g.start,
        count: Math.min(g.count, total - g.start),
        material: materialOf(mats[g.materialIndex ?? 0], st),
      });
    }
  } else {
    ranges.push({ start: 0, count: total, material: materialOf(mats, st) });
  }
  for (const r of ranges) {
    for (let k = r.start; k + 2 < r.start + r.count; k += 3) {
      const a = at(k);
      const b = at(k + 1);
      const c = at(k + 2);
      const poly: ImportedPolygon = { pos: [baseP + a, baseP + b, baseP + c], material: r.material };
      if (uv) poly.uv = [baseU + a, baseU + b, baseU + c];
      if (nrm) poly.nrm = [baseN + a, baseN + b, baseN + c];
      into.polygons.push(poly);
    }
  }
}

function checkUnsupported(mesh: THREE.Mesh, st: GltfWalkState): void {
  if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) st.warnings.add("skins");
  if (mesh.geometry.morphAttributes && Object.keys(mesh.geometry.morphAttributes).length > 0) {
    st.warnings.add("morph targets");
  }
}

function transformOf(obj: THREE.Object3D): ImportedNode["transform"] {
  const p = obj.position;
  const q = obj.quaternion;
  const s = obj.scale;
  return {
    position: [p.x, p.y, p.z],
    quaternion: [q.x, q.y, q.z, q.w] as Quat,
    scale: [s.x, s.y, s.z],
  };
}

function isMesh(o: THREE.Object3D): o is THREE.Mesh {
  return (o as THREE.Mesh).isMesh === true;
}

function walk(children: readonly THREE.Object3D[], parent: number | null, st: GltfWalkState): void {
  for (const child of children) {
    if ((child as THREE.Light).isLight || (child as THREE.Camera).isCamera) continue;
    const idx = st.nodes.length;
    const node: ImportedNode = { name: child.name, parent, transform: transformOf(child) };
    st.nodes.push(node);
    let rest: readonly THREE.Object3D[] = child.children;

    if (isMesh(child)) {
      checkUnsupported(child, st);
      const mesh: ImportedMesh = { positions: [], uvs: [], normals: [], polygons: [] };
      appendGeometry(mesh, child.geometry, child.material, st);
      node.mesh = mesh;
    } else {
      // A glTF mesh with several primitives arrives as a Group of Meshes: merge them into one
      // node with one material slot per primitive.
      const ref = st.parser.associations.get(child);
      const prims =
        ref?.meshes !== undefined
          ? child.children.filter(
              (c): c is THREE.Mesh =>
                isMesh(c) &&
                st.parser.associations.get(c)?.primitives !== undefined &&
                st.parser.associations.get(c)?.meshes === ref.meshes
            )
          : [];
      if (prims.length > 0) {
        const mesh: ImportedMesh = { positions: [], uvs: [], normals: [], polygons: [] };
        for (const prim of prims) {
          checkUnsupported(prim, st);
          appendGeometry(mesh, prim.geometry, prim.material, st);
        }
        node.mesh = mesh;
        rest = child.children.filter((c) => !prims.includes(c as THREE.Mesh));
      }
    }
    if (rest.length > 0) walk(rest, idx, st);
  }
}

function parseGltf(loader: GLTFLoader, data: ArrayBuffer | string, path: string): Promise<GLTF> {
  return new Promise((resolve, reject) => {
    loader.parse(data, path, resolve, (err) => reject(err instanceof Error ? err : new Error(String(err.message ?? err))));
  });
}

async function loadGltf(files: readonly File[], file: File, kind: "glb" | "gltf"): Promise<ImportedScene> {
  const urls: string[] = [];
  const index = fileIndex(files);
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (url.startsWith("data:") || url.startsWith("blob:")) return url;
    const f = index.get(baseOf(url).toLowerCase());
    if (!f) return url;
    const blobUrl = URL.createObjectURL(f);
    urls.push(blobUrl);
    return blobUrl;
  });
  const loader = new GLTFLoader(manager);
  try {
    const data = kind === "glb" ? await file.arrayBuffer() : await file.text();
    let gltf: GLTF;
    try {
      gltf = await parseGltf(loader, data, "");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (kind === "gltf" && files.length === 1) {
        throw new Error(
          `${msg} (a .gltf with external .bin / texture files needs those files selected together with it, or export a .glb)`
        );
      }
      throw err;
    }
    const st: GltfWalkState = {
      nodes: [],
      materials: [],
      materialIndex: new Map(),
      warnings: new Set(),
      parser: gltf.parser,
    };
    walk(gltf.scene.children, null, st);
    if (gltf.animations.length > 0) st.warnings.add(`${gltf.animations.length} animation(s)`);
    const warnings: string[] = [];
    if (st.warnings.size > 0) warnings.push(`Skipped ${[...st.warnings].join(", ")} (not supported yet).`);
    return { nodes: st.nodes, materials: st.materials, uvOrigin: "top-left", warnings };
  } finally {
    for (const u of urls) URL.revokeObjectURL(u);
  }
}

/** Reads the selected files into an `ImportedScene`. Throws an Error with a user-facing message. */
export async function loadImportedScene(files: readonly File[]): Promise<{ scene: ImportedScene; fileName: string }> {
  const found = findModelFile(files);
  if (!found) throw new Error("Pick a .glb, .gltf or .obj file");
  const scene =
    found.kind === "obj" ? await loadObj(files, found.file) : await loadGltf(files, found.file, found.kind);
  return { scene, fileName: found.file.name };
}
