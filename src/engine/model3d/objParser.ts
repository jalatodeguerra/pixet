import type { ImportedMaterial, ImportedMesh, ImportedNode, ImportedPolygon, ImportedScene } from "./modelImport.ts";
import type { Vec2, Vec3 } from "./types.ts";

/**
 * Wavefront OBJ / MTL text parsing into the neutral `ImportedScene`. Pure: no DOM, no three.
 * Supported: v, vt, vn, f (v, v/vt, v//vn, v/vt/vn, negative indices, n-gons), o / g (each
 * starts a separate node), usemtl (material slots), s (smoothing groups), mtllib names.
 * Ignored with a warning: l, p, curves and surfaces.
 */

export interface ObjParseResult {
  scene: ImportedScene;
  /** `mtllib` file names, in file order. */
  mtllibs: string[];
}

interface Builder {
  name: string;
  polygons: ImportedPolygon[];
}

function parseIndex(token: string, count: number): number | null {
  if (token === "") return null;
  const n = Number.parseInt(token, 10);
  if (!Number.isFinite(n) || n === 0) return null;
  const idx = n > 0 ? n - 1 : count + n;
  return idx >= 0 && idx < count ? idx : null;
}

function num(token: string | undefined): number {
  const n = Number.parseFloat(token ?? "");
  return Number.isFinite(n) ? n : 0;
}

export function parseObj(text: string, fallbackName = "Object"): ObjParseResult {
  const positions: Vec3[] = [];
  const uvs: Vec2[] = [];
  const normals: Vec3[] = [];
  const materials: ImportedMaterial[] = [];
  const materialIndex = new Map<string, number>();
  const mtllibs: string[] = [];
  const builders: Builder[] = [];
  const warnings: string[] = [];
  let current = null as Builder | null;
  let objectName = null as string | null;
  let material = -1;
  let smooth: boolean | undefined;
  let skippedLines = 0;
  let badFaces = 0;

  const begin = (name: string): void => {
    objectName = name;
    if (current && current.polygons.length === 0) {
      current.name = name;
      return;
    }
    current = { name, polygons: [] };
    builders.push(current);
  };

  // Join `\` line continuations, then split.
  const lines = text.replace(/\\\r?\n/g, " ").split(/\r?\n/);
  for (const raw of lines) {
    const hash = raw.indexOf("#");
    const line = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
    if (line === "") continue;
    const parts = line.split(/\s+/);
    const key = parts[0];
    switch (key) {
      case "v":
        positions.push([num(parts[1]), num(parts[2]), num(parts[3])]);
        break;
      case "vt":
        uvs.push([num(parts[1]), num(parts[2])]);
        break;
      case "vn":
        normals.push([num(parts[1]), num(parts[2]), num(parts[3])]);
        break;
      case "o":
      case "g": {
        const name = line.slice(key.length).trim();
        // A `g` that follows an `o` with no faces in between keeps the object name.
        if (key === "g" && objectName !== null && current && current.polygons.length === 0) break;
        begin(name || fallbackName);
        break;
      }
      case "usemtl": {
        const name = line.slice(key.length).trim();
        let idx = materialIndex.get(name);
        if (idx === undefined) {
          idx = materials.length;
          materials.push({ name: name || `Material ${idx + 1}` });
          materialIndex.set(name, idx);
        }
        material = idx;
        break;
      }
      case "mtllib":
        mtllibs.push(line.slice(key.length).trim());
        break;
      case "s":
        smooth = parts[1] === undefined || parts[1] === "off" || parts[1] === "0" ? false : true;
        break;
      case "f": {
        if (parts.length < 4) {
          badFaces++;
          break;
        }
        const pos: number[] = [];
        const uv: number[] = [];
        const nrm: number[] = [];
        let ok = true;
        let hasUv = true;
        let hasNrm = true;
        for (let i = 1; i < parts.length; i++) {
          const [pt, ut, nt] = parts[i].split("/");
          const p = parseIndex(pt, positions.length);
          if (p === null) {
            ok = false;
            break;
          }
          pos.push(p);
          const u = parseIndex(ut ?? "", uvs.length);
          const n = parseIndex(nt ?? "", normals.length);
          if (u === null) hasUv = false;
          else uv.push(u);
          if (n === null) hasNrm = false;
          else nrm.push(n);
        }
        if (!ok) {
          badFaces++;
          break;
        }
        if (!current) begin(fallbackName);
        const poly: ImportedPolygon = { pos, material };
        if (hasUv) poly.uv = uv;
        if (hasNrm) poly.nrm = nrm;
        if (smooth !== undefined) poly.smooth = smooth;
        current?.polygons.push(poly);
        break;
      }
      case "l":
      case "p":
      case "curv":
      case "curv2":
      case "surf":
        skippedLines++;
        break;
      default:
        break;
    }
  }

  const nodes: ImportedNode[] = [];
  for (const b of builders) {
    if (b.polygons.length === 0) continue;
    const mesh: ImportedMesh = { positions, uvs, normals, polygons: b.polygons };
    nodes.push({ name: b.name, parent: null, mesh });
  }
  if (nodes.length === 0) warnings.push("The OBJ file contains no faces.");
  if (skippedLines > 0) warnings.push(`Skipped ${skippedLines} line / point / curve element(s).`);
  if (badFaces > 0) warnings.push(`Skipped ${badFaces} malformed face(s).`);

  return { scene: { nodes, materials, uvOrigin: "bottom-left", warnings }, mtllibs };
}

export interface MtlEntry {
  /** Diffuse color (Kd), 0..1. */
  color?: Vec3;
  /** Diffuse texture file name (map_Kd), options stripped. */
  mapKd?: string;
  /** Opacity (d, or 1 - Tr). */
  alpha?: number;
}

/** Parses an MTL file into name -> properties (Kd, map_Kd, d / Tr). */
export function parseMtl(text: string): Map<string, MtlEntry> {
  const out = new Map<string, MtlEntry>();
  let cur: MtlEntry | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const hash = raw.indexOf("#");
    const line = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
    if (line === "") continue;
    const parts = line.split(/\s+/);
    const key = parts[0].toLowerCase();
    if (key === "newmtl") {
      cur = {};
      out.set(line.slice(6).trim(), cur);
    } else if (!cur) {
      continue;
    } else if (key === "kd") {
      cur.color = [num(parts[1]), num(parts[2]), num(parts[3])];
    } else if (key === "map_kd") {
      // With options (-s, -o, -mm ...) the name is the last token; otherwise take the whole rest
      // (file names may contain spaces).
      const rest = line.slice(parts[0].length).trim();
      cur.mapKd = rest.startsWith("-") ? parts[parts.length - 1] : rest;
    } else if (key === "d") {
      cur.alpha = num(parts[1]);
    } else if (key === "tr") {
      cur.alpha = 1 - num(parts[1]);
    }
  }
  return out;
}
