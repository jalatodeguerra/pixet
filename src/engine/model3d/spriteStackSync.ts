// Pure planning for keeping a Sprite Stack's `layerMaterials` in step with the Draw layers it
// slices. The app glue (components/studio3d/spriteObjects.ts) applies the plan.
import type { ModelMaterial, ModelNode } from "./types.ts";

export interface StackSyncPlan {
  /** Visible layer ids with no material in the map yet. */
  missing: string[];
  /** Layer ids in the map that are no longer sliced (deleted / hidden). */
  stale: string[];
  /** Materials bound to a stale layer that nothing else uses, safe to delete. */
  removableMaterialIds: string[];
  inSync: boolean;
}

/**
 * Compares the layers a stack should slice (`wantedLayerIds`) with its `layerMaterials` map.
 * A layer counts as covered only when its mapped material still exists. `usedElsewhere` holds
 * material ids referenced by faces or other stacks, which must not be removed.
 */
export function planStackSync(
  wantedLayerIds: readonly string[],
  layerMaterials: Readonly<Record<string, string>>,
  materials: ReadonlyArray<Pick<ModelMaterial, "id" | "source">>,
  usedElsewhere: ReadonlySet<string>
): StackSyncPlan {
  const matIds = new Set(materials.map((m) => m.id));
  const wanted = new Set(wantedLayerIds);
  const missing = wantedLayerIds.filter((id) => {
    const mat = layerMaterials[id];
    return !mat || !matIds.has(mat);
  });
  const stale = Object.keys(layerMaterials).filter((id) => !wanted.has(id));
  const removableMaterialIds: string[] = [];
  for (const id of stale) {
    const mat = layerMaterials[id];
    const entry = materials.find((m) => m.id === mat);
    if (!entry || usedElsewhere.has(mat)) continue;
    if (entry.source.kind !== "draw-canvas" || entry.source.layerId !== id) continue;
    // Another wanted layer must not share the material.
    if (wantedLayerIds.some((w) => layerMaterials[w] === mat)) continue;
    if (!removableMaterialIds.includes(mat)) removableMaterialIds.push(mat);
  }
  return { missing, stale, removableMaterialIds, inSync: missing.length === 0 && stale.length === 0 };
}

/** Material ids referenced by mesh faces and by stack modifiers of every node but `exceptNodeId`'s stacks. */
export function collectUsedMaterialIds(nodes: readonly ModelNode[], exceptNodeId: string): Set<string> {
  const used = new Set<string>();
  for (const n of nodes) {
    if (n.mesh) for (const f of n.mesh.faces) used.add(f.materialId);
    if (n.cuboid) {
      for (const face of Object.values(n.cuboid.faces)) used.add(face.materialId);
    }
    if (n.id === exceptNodeId) continue;
    for (const m of n.modifiers ?? []) {
      if (m.type === "spriteStack") for (const id of Object.values(m.layerMaterials)) used.add(id);
    }
  }
  return used;
}
