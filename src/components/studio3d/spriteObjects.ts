// App-side glue for sprite objects: the pixel resolver the sprite modifiers read from, and the
// undoable actions that create / maintain sprite nodes. The pure geometry lives in
// src/engine/model3d/spriteMesh.ts.
import { pixelEngine, type LayerCompositingInfo } from "../../engine/document/PixelEngine";
import { mutateModel3D } from "../../engine/model3d/model3dActions";
import type { ModelModifier, SpriteStackModifier } from "../../engine/model3d/modifierTypes";
import { collectUsedMaterialIds, planStackSync } from "../../engine/model3d/spriteStackSync";
import { createSpriteCardMesh, createSpriteNode } from "../../engine/model3d/spriteObject";
import {
  setSpritePixelResolver,
  type SpriteLayerPixels,
  type SpritePixelResolver,
  type SpritePixels,
} from "../../engine/model3d/spritePixels";
import type { Model3DEngine } from "../../engine/model3d/Model3DEngine";
import type { ModelNode, ModelSpriteSource } from "../../engine/model3d/types";
import { useEditorStore, type LayerItem } from "../../store/editorStore";

function isAlbedo(l: { mapRole?: string }): boolean {
  return !l.mapRole || l.mapRole === "albedo";
}

function frameOf(source: ModelSpriteSource, currentFrame: number): number {
  return typeof source.frameIndex === "number" ? source.frameIndex : currentFrame;
}

/** Raster layers a source reads, in store order (top first). */
function sourceRasterLayers(source: ModelSpriteSource, layers: readonly LayerItem[]): LayerItem[] {
  const chosen = source.layerIds && source.layerIds.length > 0 ? new Set(source.layerIds) : null;
  return layers.filter(
    (l) => l.kind === "raster" && isAlbedo(l) && (chosen ? chosen.has(l.id) : l.visible)
  );
}

const appResolver: SpritePixelResolver = {
  composite(source) {
    const st = useEditorStore.getState();
    const frame = frameOf(source, st.currentFrame);
    let infos: LayerCompositingInfo[];
    if (source.layerIds && source.layerIds.length > 0) {
      infos = sourceRasterLayers(source, st.layers).map((l) => ({
        ...l,
        visible: true,
        parentId: null,
        clipped: false,
      }));
    } else {
      infos = st.layers.filter(
        (l) => isAlbedo(l) && (l.kind === "group" || l.visible)
      );
    }
    const data = pixelEngine.compositeFrame(infos, frame).slice();
    const out: SpritePixels = { width: st.canvasWidth, height: st.canvasHeight, rgba: data };
    const heightLayer = st.layers.find((l) => l.kind === "raster" && l.visible && l.mapRole === "height");
    const hm = heightLayer ? pixelEngine.getCel(heightLayer.id, frame) : undefined;
    if (hm && !hm.isEmpty()) out.heightRgba = hm.data.slice();
    return out;
  },
  layers(source) {
    const st = useEditorStore.getState();
    const frame = frameOf(source, st.currentFrame);
    const out: SpriteLayerPixels[] = [];
    const picked = sourceRasterLayers(source, st.layers);
    for (let i = picked.length - 1; i >= 0; i--) {
      const cel = pixelEngine.getCel(picked[i].id, frame);
      if (!cel || cel.isEmpty()) continue;
      out.push({ layerId: picked[i].id, width: cel.width, height: cel.height, rgba: cel.data.slice() });
    }
    return out;
  },
  revision(source) {
    const st = useEditorStore.getState();
    const frame = frameOf(source, st.currentFrame);
    let key = `${frame}:${st.canvasWidth}x${st.canvasHeight}`;
    for (const l of st.layers) {
      if (l.kind !== "raster") {
        key += `|${l.id}${l.visible ? "v" : "h"}`;
        continue;
      }
      const cel = pixelEngine.getCel(l.id, frame);
      key += `|${l.id}${l.visible ? "v" : "h"}${l.opacity}${l.mapRole ?? ""}:${cel ? cel.revision : 0}`;
    }
    if (source.layerIds) key += `|L${source.layerIds.join(",")}`;
    return key;
  },
};

let registered = false;
/** Registers the Draw-backed pixel resolver (idempotent). */
export function registerSpritePixelResolver(): void {
  if (registered) return;
  registered = true;
  setSpritePixelResolver(appResolver);
}
registerSpritePixelResolver();

/** Cheap signature of the Draw pixels a sprite node depends on (for viewport re-sync). */
export function spriteSourceSignature(source: ModelSpriteSource): string {
  return appResolver.revision(source);
}

// ---------------------------------------------------------------------------
// Materials per Draw layer (Sprite Stack)
// ---------------------------------------------------------------------------

/**
 * Makes sure every layer a stack modifier slices has a double-sided draw-canvas material and
 * returns the layer -> material map. Reuses existing materials bound to the same layer.
 */
export function ensureLayerMaterials(eng: Model3DEngine, source: ModelSpriteSource): Record<string, string> {
  const st = useEditorStore.getState();
  const map: Record<string, string> = {};
  for (const layer of sourceRasterLayers(source, st.layers)) {
    const existing = eng.materials.find(
      (m) => m.source.kind === "draw-canvas" && m.source.layerId === layer.id
    );
    if (existing) {
      map[layer.id] = existing.id;
      continue;
    }
    const mat = eng.addMaterial({
      name: `Layer: ${layer.name}`,
      source: { kind: "draw-canvas", layerId: layer.id },
      doubleSided: true,
      alphaTest: 0.5,
      usePbrMaps: false,
    });
    map[layer.id] = mat.id;
  }
  return map;
}

function withStackMaterials(
  eng: Model3DEngine,
  node: ModelNode,
  mods: readonly ModelModifier[]
): ModelModifier[] {
  return mods.map((m) =>
    m.type === "spriteStack"
      ? ({ ...m, layerMaterials: ensureLayerMaterials(eng, node.sprite ?? {}) } as SpriteStackModifier)
      : m
  );
}

/**
 * Applies a new modifier list to a node, turning it into a sprite object when it gains a
 * sprite modifier and refreshing the per-layer stack materials. Call inside mutateModel3D.
 */
export function setNodeModifiersWithSprite(
  eng: Model3DEngine,
  nodeId: string,
  list: ModelModifier[]
): void {
  const n = eng.getNode(nodeId);
  if (!n || n.kind !== "mesh") return;
  const hasSprite = list.some((m) => m.type === "spriteExtrude" || m.type === "spriteStack" || m.type === "spriteShape");
  if (hasSprite && !n.sprite) eng.updateNode(nodeId, { sprite: {} });
  const node = eng.getNode(nodeId) as ModelNode;
  eng.updateNode(nodeId, { modifiers: withStackMaterials(eng, node, list) });
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** Add > Sprite from Draw: a card the size of the Draw canvas with a Sprite Extrude modifier. */
export function addSpriteFromDraw(): string {
  const st = useEditorStore.getState();
  return mutateModel3D("Add Sprite from Draw", (eng) => {
    const n = createSpriteNode({
      name: `Sprite ${eng.nodes.filter((x) => x.sprite).length + 1}`,
      width: st.canvasWidth,
      height: st.canvasHeight,
      materialId: eng.materials[0]?.id,
    });
    eng.addNode(n);
    return n.id;
  });
}

/** Updates the sprite source (layer / frame) of a node. */
export function setSpriteSource(nodeId: string, source: ModelSpriteSource): void {
  mutateModel3D("Set Sprite Source", (eng) => {
    const n = eng.getNode(nodeId);
    if (!n || n.kind !== "mesh") return;
    eng.updateNode(nodeId, { sprite: source });
    // The card's material decides what the generated faces sample: bind it to the chosen
    // layer (or back to the composite Draw material) so texture and geometry agree.
    const card = eng.getNode(nodeId)?.mesh;
    if (card && card.faces.length === 1 && card.faces[0].id === "sprite-card") {
      const single = source.layerIds && source.layerIds.length === 1 ? source.layerIds[0] : null;
      const matId = single
        ? ensureLayerMaterials(eng, { layerIds: [single] })[single]
        : (eng.materials.find((m) => m.source.kind === "draw-canvas" && !m.source.layerId) ?? eng.materials[0])?.id;
      if (matId) {
        const mesh = { vertices: card.vertices, faces: [{ ...card.faces[0], materialId: matId }] };
        eng.updateNode(nodeId, { mesh });
      }
    }
    const node = eng.getNode(nodeId) as ModelNode;
    if (node.modifiers?.some((m) => m.type === "spriteStack")) {
      eng.updateNode(nodeId, { modifiers: withStackMaterials(eng, node, node.modifiers) });
    }
  });
}

/** Re-reads the Draw layers: refreshes per-layer stack materials and forces a re-evaluation. */
export function refreshSprite(nodeId: string): void {
  mutateModel3D("Refresh Sprite", (eng) => {
    const node = eng.getNode(nodeId);
    if (!node || node.kind !== "mesh") return;
    const st = useEditorStore.getState();
    // Un-edited card: follow the current Draw canvas size.
    if (node.mesh && node.mesh.faces.length === 1 && node.mesh.faces[0].id === "sprite-card") {
      eng.updateNode(nodeId, {
        mesh: createSpriteCardMesh(st.canvasWidth, st.canvasHeight, node.mesh.faces[0].materialId),
      });
    }
    const fresh = eng.getNode(nodeId) as ModelNode;
    if (fresh.modifiers) {
      eng.updateNode(nodeId, { modifiers: withStackMaterials(eng, fresh, fresh.modifiers) });
    }
  });
}

// ---------------------------------------------------------------------------
// Automatic Sprite Stack layer sync
// ---------------------------------------------------------------------------

let syncing = false;

/**
 * Brings every Sprite Stack's `layerMaterials` in line with the Draw layers it slices: layers
 * added later get a draw-canvas material, layers that left the stack are dropped (and their
 * material removed when nothing else uses it). It is idempotent and deliberately writes no undo
 * entry (it is bookkeeping that follows Draw edits, so it must not clutter history); it only
 * bumps the model version so the viewport re-evaluates. Returns true when anything changed.
 */
export function syncSpriteStackLayers(): boolean {
  if (syncing) return false;
  const eng = pixelEngine.model3d;
  const st = useEditorStore.getState();
  let changed = false;
  syncing = true;
  try {
    for (const node of [...eng.nodes]) {
      if (!node.sprite || !node.modifiers?.some((m) => m.type === "spriteStack")) continue;
      const source = node.sprite;
      const wanted = sourceRasterLayers(source, st.layers).map((l) => l.id);
      const used = collectUsedMaterialIds(eng.nodes, node.id);
      let dirty = false;
      const removable = new Set<string>();
      for (const m of node.modifiers) {
        if (m.type !== "spriteStack") continue;
        const plan = planStackSync(wanted, m.layerMaterials, eng.materials, used);
        if (plan.inSync) continue;
        dirty = true;
        for (const id of plan.removableMaterialIds) removable.add(id);
      }
      if (!dirty) continue;
      const fresh = ensureLayerMaterials(eng, source);
      const modifiers = node.modifiers.map((m) =>
        m.type === "spriteStack" ? ({ ...m, layerMaterials: { ...fresh } } as SpriteStackModifier) : m
      );
      eng.updateNode(node.id, { modifiers });
      const keep = new Set(Object.values(fresh));
      for (const id of removable) if (!keep.has(id)) eng.removeMaterial(id);
      changed = true;
    }
  } finally {
    syncing = false;
  }
  if (changed) {
    st.bumpModel3DVersion();
    pixelEngine.emitChange();
  }
  return changed;
}

let watching = false;
/** Re-syncs stacks whenever the Draw layer list or the Model scene changes (idempotent). */
export function watchSpriteStackLayers(): void {
  if (watching) return;
  watching = true;
  useEditorStore.subscribe((s, prev) => {
    if (s.layers !== prev.layers || s.model3dVersion !== prev.model3dVersion) {
      queueMicrotask(() => {
        syncSpriteStackLayers();
      });
    }
  });
}
watchSpriteStackLayers();
