// Sprite objects: mesh nodes whose pixels come from the Draw document. The base mesh is a flat
// card (1 sprite pixel = 1 scene pixel unit); the sprite modifiers turn it into real geometry.
import { DEFAULT_MODEL3D_MATERIAL_ID } from "./Model3DEngine.ts";
import { createModifier } from "./modifierTypes.ts";
import type { ModelModifier } from "./modifierTypes.ts";
import type { ModelNode, ModelSpriteSource, PolyMeshData } from "./types.ts";
import { createDefaultTransform } from "./Model3DEngine.ts";

/** Upright card facing +Z: centred on X, bottom on the ground, UVs in texel coordinates. */
export function createSpriteCardMesh(width: number, height: number, materialId: string): PolyMeshData {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  return {
    vertices: [
      [-w / 2, 0, 0],
      [w / 2, 0, 0],
      [w / 2, h, 0],
      [-w / 2, h, 0],
    ],
    faces: [
      {
        id: "sprite-card",
        verts: [0, 1, 2, 3],
        uvs: [
          [0, h],
          [w, h],
          [w, 0],
          [0, 0],
        ],
        triSplit: "02",
        flatShading: true,
        materialId,
      },
    ],
  };
}

export interface CreateSpriteNodeOptions {
  id?: string;
  name?: string;
  width: number;
  height: number;
  materialId?: string;
  source?: ModelSpriteSource;
  modifiers?: ModelModifier[];
}

let spriteSeq = 1;

/** A sprite object node with a default Sprite Extrude modifier (unless `modifiers` is given). */
export function createSpriteNode(opts: CreateSpriteNodeOptions): ModelNode {
  const id = opts.id?.trim() || `sprite-${spriteSeq++}`;
  return {
    id,
    name: opts.name?.trim() || "Sprite",
    kind: "mesh",
    parentId: null,
    visible: true,
    locked: false,
    collider: "none",
    transform: createDefaultTransform({}),
    mesh: createSpriteCardMesh(opts.width, opts.height, opts.materialId ?? DEFAULT_MODEL3D_MATERIAL_ID),
    modifiers: opts.modifiers ?? [createModifier("spriteExtrude")],
    sprite: opts.source ?? {},
  };
}
