import { useEffect, useRef, useState } from "react";
import {
  Camera,
  ChevronDown,
  ChevronRight,
  Monitor,
  MoreHorizontal,
  Plus,
  Trash2,
} from "lucide-react";
import { mutateModel3D } from "../../engine/model3d/model3dActions";
import { convertNodeCuboidToMesh } from "../../engine/model3d/meshOps";
import {
  MAX_MODIFIER_FACES,
  MODIFIER_LABELS,
  MODIFIER_LIMITS,
  MODIFIER_TYPES,
  SPRITE_MODIFIER_TYPES,
  SPRITE_SHAPE_MODIFIER_KINDS,
  applyAllModifiers,
  applyModifier,
  createModifier,
  duplicateModifier,
  isEvaluationTruncated,
  moveModifier,
  removeModifier,
  updateModifier,
} from "../../engine/model3d/modifiers";
import type { ModelModifier, ModifierType } from "../../engine/model3d/modifiers";
import type { Model3DEngine } from "../../engine/model3d/Model3DEngine";
import type { ModelNode } from "../../engine/model3d/types";
import { PropSection } from "./PropertiesEditor";
import { setNodeModifiersWithSprite } from "./spriteObjects";

interface NumFieldProps {
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  integer?: boolean;
  onCommit: (v: number) => void;
}

/** Number input that commits on blur / Enter (one undo step per edit, not per keystroke). */
function NumField({ label, value, step = 1, min, max, integer, onCommit }: NumFieldProps) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    let v = Number(text);
    if (!Number.isFinite(v)) {
      setText(String(value));
      return;
    }
    if (integer) v = Math.round(v);
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    setText(String(v));
    if (v !== value) onCommit(v);
  };
  return (
    <label className="m3d-field-label">
      <span>{label}</span>
      <input
        type="number"
        className="m3d-num-input"
        step={step}
        min={min}
        max={max}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
          e.stopPropagation();
        }}
      />
    </label>
  );
}

function Vec3Fields({
  label,
  value,
  step,
  onCommit,
}: {
  label: string;
  value: [number, number, number];
  step?: number;
  onCommit: (v: [number, number, number]) => void;
}) {
  return (
    <div className="m3d-mod-vec">
      <span className="m3d-mod-vec-label">{label}</span>
      <div className="m3d-mod-vec-row">
        {(["X", "Y", "Z"] as const).map((ax, i) => (
          <NumField
            key={ax}
            label={ax}
            value={value[i]}
            step={step}
            onCommit={(v) => {
              const next: [number, number, number] = [value[0], value[1], value[2]];
              next[i] = v;
              onCommit(next);
            }}
          />
        ))}
      </div>
    </div>
  );
}

function setNodeModifiers(eng: Model3DEngine, nodeId: string, list: ModelModifier[]): void {
  setNodeModifiersWithSprite(eng, nodeId, list);
}

function editModifiers(
  nodeId: string,
  label: string,
  fn: (list: ReadonlyArray<ModelModifier>) => ModelModifier[]
): void {
  mutateModel3D(label, (eng) => {
    const n = eng.getNode(nodeId);
    if (!n || n.kind !== "mesh") return;
    setNodeModifiers(eng, nodeId, fn(n.modifiers ?? []));
  });
}

function bake(nodeId: string, label: string, modifierId: string | null): void {
  mutateModel3D(label, (eng) => {
    const n = eng.getNode(nodeId);
    if (!n || !n.mesh) return;
    const baked = modifierId ? applyModifier(n, modifierId) : applyAllModifiers(n);
    const idx = eng.nodes.findIndex((x) => x.id === nodeId);
    if (idx < 0 || baked === n) return;
    eng.nodes[idx] = baked;
    // Topology changed: element indices of the old selection are meaningless now.
    eng.selectedVertices[nodeId] = [];
    eng.selectedEdges[nodeId] = [];
    eng.selectedFaces[nodeId] = [];
  });
}

function ModifierParams({ nodeId, mod }: { nodeId: string; mod: ModelModifier }) {
  const patch = (patchObj: Record<string, unknown>) =>
    editModifiers(nodeId, `Edit ${mod.name} Modifier`, (list) =>
      updateModifier(list, mod.id, patchObj)
    );
  switch (mod.type) {
    case "mirror":
      return (
        <>
          <div className="m3d-mod-axes">
            {(["x", "y", "z"] as const).map((ax) => (
              <button
                key={ax}
                type="button"
                className={`m3d-btn-compact ${mod.axes[ax] ? "active" : ""}`}
                title={`Mirror across the ${ax.toUpperCase()} plane through the pivot`}
                onClick={() => patch({ axes: { ...mod.axes, [ax]: !mod.axes[ax] } })}
              >
                {ax.toUpperCase()}
              </button>
            ))}
          </div>
          <label className="m3d-checkbox-row">
            <input
              type="checkbox"
              checked={mod.mergeSeam}
              onChange={(e) => patch({ mergeSeam: e.target.checked })}
            />
            <span>Merge seam vertices</span>
          </label>
          <label className="m3d-checkbox-row" title="Edit Mode: vertices on the mirror plane stay on it, and vertices dragged across it are clamped to it">
            <input
              type="checkbox"
              checked={mod.clipping}
              data-testid="m3d-mirror-clipping"
              onChange={(e) => patch({ clipping: e.target.checked })}
            />
            <span>Clipping</span>
          </label>
          <NumField
            label="Merge threshold (px)"
            value={mod.mergeThresholdPx}
            step={0.01}
            min={0}
            onCommit={(v) => patch({ mergeThresholdPx: v })}
          />
          <span className="m3d-mod-vec-label">Mirrored copy UVs</span>
          <div className="m3d-mod-axes">
            <button
              type="button"
              className={`m3d-btn-compact ${mod.flipU ? "active" : ""}`}
              data-testid="m3d-mirror-flipu"
              title="Flip the mirrored copy's UVs horizontally (about the source UV bounds)"
              onClick={() => patch({ flipU: !mod.flipU })}
            >
              Flip U
            </button>
            <button
              type="button"
              className={`m3d-btn-compact ${mod.flipV ? "active" : ""}`}
              data-testid="m3d-mirror-flipv"
              title="Flip the mirrored copy's UVs vertically"
              onClick={() => patch({ flipV: !mod.flipV })}
            >
              Flip V
            </button>
          </div>
          <NumField
            label="Offset U (px)"
            value={mod.offsetU}
            step={1}
            onCommit={(v) => patch({ offsetU: v })}
          />
          {mod.offsetU !== 0 && (
            <span className="mode-hint">The mirrored copy samples a different texture area, so it can be painted on its own.</span>
          )}
        </>
      );
    case "array":
      return (
        <>
          <NumField
            label="Count"
            value={mod.count}
            min={1}
            max={MODIFIER_LIMITS.maxArrayCount}
            integer
            onCommit={(v) => patch({ count: v })}
          />
          <Vec3Fields
            label="Relative offset (x bounds)"
            value={mod.relativeOffset}
            step={0.1}
            onCommit={(v) => patch({ relativeOffset: v })}
          />
          <Vec3Fields
            label="Constant offset (px)"
            value={mod.constantOffsetPx}
            onCommit={(v) => patch({ constantOffsetPx: v })}
          />
          <label className="m3d-checkbox-row">
            <input
              type="checkbox"
              checked={mod.mergeAdjacent}
              onChange={(e) => patch({ mergeAdjacent: e.target.checked })}
            />
            <span>Merge adjacent copies</span>
          </label>
          {mod.mergeAdjacent && (
            <NumField
              label="Merge threshold (px)"
              value={mod.mergeThresholdPx}
              step={0.01}
              min={0}
              onCommit={(v) => patch({ mergeThresholdPx: v })}
            />
          )}
        </>
      );
    case "subdivide":
      return (
        <>
          <label className="m3d-field-label" title="Simple keeps the shape; Smooth rounds it (Catmull-Clark)">
            <span>Mode</span>
            <select
              className="m3d-select"
              value={mod.mode ?? "simple"}
              onChange={(e) => patch({ mode: e.target.value })}
            >
              <option value="simple">Simple (linear)</option>
              <option value="smooth">Smooth (Catmull-Clark)</option>
            </select>
          </label>
          <NumField
            label="Levels"
            value={mod.levels}
            min={1}
            max={MODIFIER_LIMITS.maxSubdivideLevels}
            integer
            onCommit={(v) => patch({ levels: v })}
          />
        </>
      );
    case "solidify":
      return (
        <>
          <div className="m3d-inline-pair">
            <NumField
              label="Thickness (px)"
              value={mod.thicknessPx}
              step={0.5}
              onCommit={(v) => patch({ thicknessPx: v })}
            />
            <NumField
              label="Offset (-1..1)"
              value={mod.offset}
              step={0.1}
              min={-1}
              max={1}
              onCommit={(v) => patch({ offset: v })}
            />
          </div>
          <label className="m3d-checkbox-row">
            <input
              type="checkbox"
              checked={mod.rim}
              onChange={(e) => patch({ rim: e.target.checked })}
            />
            <span>Fill rim</span>
          </label>
        </>
      );
    case "bevel":
      return (
        <>
          <div className="m3d-inline-pair">
            <NumField
              label="Width (px)"
              value={mod.widthPx}
              step={0.5}
              min={0}
              onCommit={(v) => patch({ widthPx: v })}
            />
            <NumField
              label="Angle (deg)"
              value={mod.angleDeg}
              min={0}
              max={180}
              onCommit={(v) => patch({ angleDeg: v })}
            />
          </div>
          <NumField
            label="Segments"
            value={mod.segments}
            min={1}
            max={6}
            integer
            onCommit={(v) => patch({ segments: v })}
          />
        </>
      );
    case "triangulate":
      return <span className="mode-hint">Splits every quad into two triangles.</span>;
    case "simpleDeform":
      return (
        <>
          <label className="m3d-field-label">
            <span>Mode</span>
            <select
              className="m3d-select"
              data-testid="m3d-deform-mode"
              value={mod.mode}
              onChange={(e) => patch({ mode: e.target.value })}
            >
              <option value="bend">Bend</option>
              <option value="taper">Taper</option>
              <option value="twist">Twist</option>
            </select>
          </label>
          <div className="m3d-mod-axes" title="Axis the deformation runs along">
            {(["x", "y", "z"] as const).map((ax) => (
              <button
                key={ax}
                type="button"
                className={`m3d-btn-compact ${mod.axis === ax ? "active" : ""}`}
                onClick={() => patch({ axis: ax })}
              >
                {ax.toUpperCase()}
              </button>
            ))}
          </div>
          {mod.mode === "taper" ? (
            <NumField
              label="Factor"
              value={mod.factor}
              step={0.1}
              min={-10}
              max={10}
              onCommit={(v) => patch({ factor: v })}
            />
          ) : (
            <NumField
              label="Angle (deg)"
              value={mod.angleDeg}
              step={5}
              min={-720}
              max={720}
              onCommit={(v) => patch({ angleDeg: v })}
            />
          )}
          <span className="mode-hint">
            {mod.mode === "bend"
              ? "Arcs the mesh over its length on the axis; the low end stays put."
              : mod.mode === "twist"
                ? "Rotates each slice about the pivot; the angle is the total twist."
                : "Scales the cross section about the pivot: 1 + factor along the length."}
          </span>
        </>
      );
    case "decimate":
      return (
        <>
          <label className="m3d-field-label">
            <span>Mode</span>
            <select
              className="m3d-select"
              data-testid="m3d-decimate-mode"
              value={mod.mode}
              onChange={(e) => patch({ mode: e.target.value })}
            >
              <option value="collapse">Collapse (ratio)</option>
              <option value="planar">Planar (tris to quads)</option>
            </select>
          </label>
          {mod.mode === "collapse" ? (
            <NumField
              label="Ratio (0.01..1)"
              value={mod.ratio}
              step={0.05}
              min={0.01}
              max={1}
              onCommit={(v) => patch({ ratio: v })}
            />
          ) : (
            <NumField
              label="Max angle (deg)"
              value={mod.angleDeg}
              step={1}
              min={0}
              max={90}
              onCommit={(v) => patch({ angleDeg: v })}
            />
          )}
        </>
      );
    case "screw":
      return (
        <>
          <div className="m3d-mod-axes" title="Axis through the node pivot">
            {(["x", "y", "z"] as const).map((ax) => (
              <button
                key={ax}
                type="button"
                className={`m3d-btn-compact ${mod.axis === ax ? "active" : ""}`}
                onClick={() => patch({ axis: ax })}
              >
                {ax.toUpperCase()}
              </button>
            ))}
          </div>
          <div className="m3d-inline-pair">
            <NumField
              label="Angle (deg)"
              value={mod.angleDeg}
              step={15}
              min={-720}
              max={720}
              onCommit={(v) => patch({ angleDeg: v })}
            />
            <NumField
              label="Steps"
              value={mod.steps}
              min={1}
              max={MODIFIER_LIMITS.maxScrewSteps}
              integer
              onCommit={(v) => patch({ steps: v })}
            />
          </div>
          <NumField
            label="Height (px)"
            value={mod.screwPx}
            step={1}
            onCommit={(v) => patch({ screwPx: v })}
          />
          <span className="mode-hint">Sweeps the mesh's wire edges (or open boundary) around the pivot axis.</span>
        </>
      );
    case "spriteExtrude":
      return (
        <>
          <div className="m3d-inline-pair">
            <NumField
              label="Depth (px)"
              value={mod.depthPx}
              step={0.5}
              min={0}
              max={MODIFIER_LIMITS.maxSpriteDepthPx}
              onCommit={(v) => patch({ depthPx: v })}
            />
            <NumField
              label="Alpha cutoff"
              value={mod.alphaThreshold}
              min={1}
              max={255}
              integer
              onCommit={(v) => patch({ alphaThreshold: v })}
            />
          </div>
          <label className="m3d-field-label">
            <span>Profile</span>
            <select
              className="m3d-select"
              value={mod.profile}
              onChange={(e) => patch({ profile: e.target.value })}
            >
              <option value="slab">Slab</option>
              <option value="bevel">Bevel</option>
              <option value="pillow">Pillow</option>
              <option value="heightmap">Height map layer</option>
            </select>
          </label>
          {mod.depthPx === 0 && <span className="mode-hint">Depth 0 builds a single-sided card.</span>}
        </>
      );
    case "spriteStack":
      return (
        <>
          <div className="m3d-inline-pair">
            <NumField
              label="Slice spacing (px)"
              value={mod.sliceSpacingPx}
              step={0.25}
              min={0.25}
              max={MODIFIER_LIMITS.maxSpriteSliceSpacingPx}
              onCommit={(v) => patch({ sliceSpacingPx: v })}
            />
            <NumField
              label="Alpha cutoff"
              value={mod.alphaThreshold}
              min={1}
              max={255}
              integer
              onCommit={(v) => patch({ alphaThreshold: v })}
            />
          </div>
          <span className="mode-hint">One slice per visible Draw layer, bottom to top.</span>
        </>
      );
    case "spriteShape": {
      const flat = mod.shape === "card" || mod.shape === "triangleCard";
      const round =
        mod.shape === "sphere" || mod.shape === "ellipsoid" || mod.shape === "capsule";
      const segs = round || mod.shape === "cylinder" || mod.shape === "cone";
      return (
        <>
          <label className="m3d-field-label">
            <span>Shape</span>
            <select
              className="m3d-select"
              value={mod.shape}
              onChange={(e) => patch({ shape: e.target.value })}
            >
              {SPRITE_SHAPE_MODIFIER_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          <div className="m3d-inline-pair">
            <NumField label="Size X (0 auto)" value={mod.sizeX} min={0} max={MODIFIER_LIMITS.maxSpriteShapeSize} integer onCommit={(v) => patch({ sizeX: v })} />
            <NumField label="Size Y (0 auto)" value={mod.sizeY} min={0} max={MODIFIER_LIMITS.maxSpriteShapeSize} integer onCommit={(v) => patch({ sizeY: v })} />
            {!flat && (
              <NumField label="Size Z (0 auto)" value={mod.sizeZ} min={0} max={MODIFIER_LIMITS.maxSpriteShapeSize} integer onCommit={(v) => patch({ sizeZ: v })} />
            )}
          </div>
          {segs && (
            <NumField label="Segments" value={mod.segments} min={3} max={24} integer onCommit={(v) => patch({ segments: v })} />
          )}
          {round && (
            <NumField label="Rings" value={mod.rings} min={2} max={16} integer onCommit={(v) => patch({ rings: v })} />
          )}
          {(mod.shape === "cone" || mod.shape === "pyramid" || mod.shape === "triangleCard") && (
            <label className="m3d-field-label">
              <span>Apex</span>
              <select className="m3d-select" value={mod.apex} onChange={(e) => patch({ apex: e.target.value })}>
                <option value="up">Up</option>
                <option value="down">Down</option>
              </select>
            </label>
          )}
          <label className="m3d-checkbox-row">
            <input
              type="checkbox"
              checked={mod.clipToAlpha}
              onChange={(e) => patch({ clipToAlpha: e.target.checked })}
            />
            <span>Clip to sprite alpha</span>
          </label>
        </>
      );
    }
  }
}

function ModifierCard({
  nodeId,
  mod,
  index,
  count,
  collapsed,
  onToggleCollapsed,
}: {
  nodeId: string;
  mod: ModelModifier;
  index: number;
  count: number;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}) {
  const label = `${mod.name} Modifier`;
  return (
    <div className={`m3d-list-card m3d-mod-card ${mod.enabled ? "" : "m3d-mod-off"}`} data-modifier-type={mod.type}>
      <div className="m3d-mod-head">
        <button
          type="button"
          className="m3d-mod-icon-btn"
          title={collapsed ? "Expand" : "Collapse"}
          aria-label={collapsed ? "Expand modifier" : "Collapse modifier"}
          onClick={onToggleCollapsed}
        >
          {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
        </button>
        <span className="m3d-mod-name" title={mod.name}>
          {mod.name}
        </span>
        <button
          type="button"
          className={`m3d-mod-icon-btn ${mod.showInViewport ? "on" : ""}`}
          title="Show in viewport"
          aria-label="Toggle modifier in viewport"
          aria-pressed={mod.showInViewport}
          onClick={() =>
            editModifiers(nodeId, `Toggle ${label} Viewport`, (l) =>
              updateModifier(l, mod.id, { showInViewport: !mod.showInViewport })
            )
          }
        >
          <Monitor size={12} />
        </button>
        <button
          type="button"
          className={`m3d-mod-icon-btn ${mod.enabled ? "on" : ""}`}
          title="Enabled for render / export / bake"
          aria-label="Toggle modifier for render and export"
          aria-pressed={mod.enabled}
          onClick={() =>
            editModifiers(nodeId, `Toggle ${label}`, (l) =>
              updateModifier(l, mod.id, { enabled: !mod.enabled })
            )
          }
        >
          <Camera size={12} />
        </button>
        <button
          type="button"
          className="m3d-mod-icon-btn"
          title="Delete"
          aria-label="Delete modifier"
          onClick={() => editModifiers(nodeId, `Delete ${label}`, (l) => removeModifier(l, mod.id))}
        >
          <Trash2 size={12} />
        </button>
        <ModMoreMenu
          label="Modifier actions"
          items={[
            {
              label: "Move Up",
              disabled: index === 0,
              onSelect: () => editModifiers(nodeId, `Move ${label} Up`, (l) => moveModifier(l, mod.id, -1)),
            },
            {
              label: "Move Down",
              disabled: index === count - 1,
              onSelect: () => editModifiers(nodeId, `Move ${label} Down`, (l) => moveModifier(l, mod.id, 1)),
            },
            {
              label: "Duplicate",
              disabled: count >= MODIFIER_LIMITS.maxModifiersPerNode,
              onSelect: () => editModifiers(nodeId, `Duplicate ${label}`, (l) => duplicateModifier(l, mod.id)),
            },
            {
              label: "Apply",
              title: "Bake this modifier (and the ones above it) into the mesh",
              onSelect: () => bake(nodeId, `Apply ${label}`, mod.id),
            },
          ]}
        />
      </div>
      {!collapsed && (
        <div className="m3d-mod-body">
          <ModifierParams nodeId={nodeId} mod={mod} />
        </div>
      )}
    </div>
  );
}

interface ModMoreItem {
  label: string;
  title?: string;
  disabled?: boolean;
  onSelect: () => void;
}

/** Small "⋯" popup menu used for per-modifier Apply and the Add row's Apply All. */
function ModMoreMenu({ label, items }: { label: string; items: ModMoreItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);
  return (
    <span className="m3d-mod-more" ref={ref}>
      <button
        type="button"
        className={`m3d-mod-icon-btn${open ? " on" : ""}`}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal size={12} />
      </button>
      {open && (
        <div className="m3d-mod-more-popup" role="menu">
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              className="m3d-vh-item"
              title={it.title}
              disabled={it.disabled}
              onClick={() => {
                setOpen(false);
                it.onSelect();
              }}
            >
              <span className="m3d-vh-item-label">{it.label}</span>
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

export function ModifierPanel({ node }: { node: ModelNode | null | undefined }) {
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  if (!node || (node.kind !== "mesh" && node.kind !== "cuboid")) return null;

  if (node.kind === "cuboid") {
    return (
      <PropSection id="modifiers" title="Modifiers" testId="modifier-panel">
        <span className="mode-hint">Modifiers need a mesh. Convert this cuboid to a mesh first.</span>
        <button
          type="button"
          className="m3d-btn"
          style={{ justifyContent: "center" }}
          onClick={() =>
            mutateModel3D("Convert Cuboid to Mesh", (eng) => {
              const n = eng.getNode(node.id);
              if (!n) return;
              const converted = convertNodeCuboidToMesh(n);
              const idx = eng.nodes.findIndex((x) => x.id === n.id);
              if (idx >= 0) eng.nodes[idx] = converted;
            })
          }
        >
          Convert to Mesh
        </button>
      </PropSection>
    );
  }

  const mods = node.modifiers ?? [];
  const truncated =
    isEvaluationTruncated(node, "viewport") || isEvaluationTruncated(node, "export");
  const toggleCollapsed = (id: string) =>
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <PropSection id="modifiers" title="Modifiers" badge={mods.length} testId="modifier-panel">

      <div className="m3d-mod-add">
        <Plus size={12} />
        <select
          className="m3d-select"
          aria-label="Add Modifier"
          value=""
          disabled={mods.length >= MODIFIER_LIMITS.maxModifiersPerNode}
          onChange={(e) => {
            const type = e.target.value as ModifierType;
            if (!type) return;
            const created = createModifier(type);
            editModifiers(node.id, `Add ${MODIFIER_LABELS[type]} Modifier`, (l) => [...l, created]);
          }}
        >
          <option value="">Add Modifier…</option>
          {MODIFIER_TYPES.filter((t) => !SPRITE_MODIFIER_TYPES.includes(t)).map((t) => (
            <option key={t} value={t}>
              {MODIFIER_LABELS[t]}
            </option>
          ))}
          <optgroup label="Sprite">
            {SPRITE_MODIFIER_TYPES.map((t) => (
              <option key={t} value={t}>
                {MODIFIER_LABELS[t]}
              </option>
            ))}
          </optgroup>
        </select>
        <ModMoreMenu
          label="More modifier actions"
          items={[
            {
              label: "Apply All",
              title: "Bake every modifier into the mesh",
              disabled: mods.length === 0,
              onSelect: () => bake(node.id, "Apply All Modifiers", null),
            },
          ]}
        />
      </div>

      {mods.length === 0 && (
        <span className="mode-hint">
          Non-destructive effects applied top to bottom. Edit Mode still edits the base mesh.
        </span>
      )}

      {truncated && (
        <span className="m3d-mod-warning" role="alert">
          Face limit ({MAX_MODIFIER_FACES.toLocaleString()}) reached: later modifiers are skipped.
        </span>
      )}

      {mods.map((m, i) => (
        <ModifierCard
          key={m.id}
          nodeId={node.id}
          mod={m}
          index={i}
          count={mods.length}
          collapsed={collapsedIds.has(m.id)}
          onToggleCollapsed={() => toggleCollapsed(m.id)}
        />
      ))}
    </PropSection>
  );
}
