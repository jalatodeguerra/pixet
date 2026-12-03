import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, CircleDot, Eye, EyeOff, Magnet, ScanLine } from "lucide-react";
import {
  enterEditMode,
  exitEditMode,
  isEditMode,
  setEditGranularity,
} from "../../engine/model3d/editMode";
import { pixelEngine } from "../../engine/document/PixelEngine";
import { computeMeshStats } from "../../engine/model3d/quadOps";
import {
  SHADING_MENU_ENTRIES,
  VIEW_MENU_ENTRIES,
  gizmoAxisPoints,
  gizmoViewPreset,
  projectionTogglePatch,
  shadingButtonLabel,
  type GizmoAxis,
} from "../../engine/model3d/studio3dViewOptions";
import {
  FALLOFF_ENTRIES,
  MAX_PROPORTIONAL_SIZE,
  MIN_PROPORTIONAL_SIZE,
  falloffLabel,
} from "../../engine/model3d/proportional";
import {
  SNAP_TARGET_ENTRIES,
  SNAP_WITH_ENTRIES,
  snapTargetLabel,
} from "../../engine/model3d/snapTargets";
import {
  TRANSFORM_ORIENTATION_ENTRIES,
  transformOrientationLabel,
} from "../../engine/model3d/modalTransform";
import { PIVOT_POINT_ENTRIES, pivotPointLabel } from "../../engine/model3d/selectionGroups";
import type { Rotate3DCameraPreset } from "../../engine/tools/rotate3d";
import { useEditorStore } from "../../store/editorStore";
import { applyStudio3DCameraPreset } from "./studio3dActions";

const AXIS_COLORS: Record<GizmoAxis, string> = {
  x: "#e05555",
  y: "#4db86a",
  z: "#4c8bf5",
};

interface HeaderMenuProps {
  label: ReactNode;
  title: string;
  align?: "left" | "right";
  testId?: string;
  /** Position the popup with `position: fixed` so scrolling/clipping parents
   *  (like the options bar, which scrolls horizontally) don't cut it off. */
  fixed?: boolean;
  children: (close: () => void) => ReactNode;
}

/** Small flat dropdown used by the viewport header and the 3D options bar. */
export function HeaderMenu({
  label,
  title,
  align = "left",
  testId,
  fixed = false,
  children,
}: HeaderMenuProps) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="m3d-vh-menu" ref={ref}>
      <button
        type="button"
        className={`m3d-vh-btn${open ? " active" : ""}`}
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid={testId}
        onClick={(e) => {
          if (fixed) setAnchor(e.currentTarget.getBoundingClientRect());
          setOpen((v) => !v);
        }}
      >
        <span>{label}</span>
        <ChevronDown size={10} />
      </button>
      {open && (
        <div
          className={`m3d-vh-popup align-${align}`}
          role="menu"
          style={
            fixed && anchor
              ? {
                  position: "fixed",
                  top: anchor.bottom + 3,
                  ...(align === "right"
                    ? { right: window.innerWidth - anchor.right, left: "auto" }
                    : { left: anchor.left }),
                  zIndex: 1000,
                }
              : undefined
          }
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  label,
  hint,
  checked,
  onClick,
}: {
  label: string;
  hint?: string;
  checked?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`m3d-vh-item${checked ? " checked" : ""}`}
      onClick={onClick}
    >
      <span className="m3d-vh-check">{checked ? <Check size={11} /> : null}</span>
      <span className="m3d-vh-item-label">{label}</span>
      {hint && <span className="m3d-vh-item-hint">{hint}</span>}
    </button>
  );
}

/** Snapping magnet (Shift+Tab) + target / "snap with" dropdown, and proportional editing (O) + falloff dropdown. */
function EditAssistRow() {
  const studio3d = useEditorStore((s) => s.studio3d);
  const patch = useEditorStore((s) => s.patchStudio3D);
  return (
    <div className="m3d-vh-row" data-testid="m3d-assist-row">
      <button
        type="button"
        className={`m3d-vh-icon${studio3d.snapEnabled ? " active" : ""}`}
        title="Snapping (Shift+Tab). Hold Ctrl during G to invert."
        aria-label="Snapping"
        aria-pressed={studio3d.snapEnabled}
        data-testid="m3d-snap-toggle"
        onClick={() => patch({ snapEnabled: !studio3d.snapEnabled })}
      >
        <Magnet size={13} />
      </button>
      <HeaderMenu
        label={snapTargetLabel(studio3d.snapTarget)}
        title="Snap target: what grab snaps to"
        align="right"
        testId="m3d-snap-menu"
      >
        {(close) => (
          <>
            <div className="m3d-vh-menu-title">Snap To</div>
            {SNAP_TARGET_ENTRIES.map((t) => (
              <MenuItem
                key={t.id}
                label={t.label}
                hint={t.id === "increment" ? `${studio3d.snapPx} px` : undefined}
                checked={studio3d.snapTarget === t.id}
                onClick={() => {
                  patch({ snapTarget: t.id });
                  close();
                }}
              />
            ))}
            <div className="m3d-vh-menu-sep" />
            <div className="m3d-vh-menu-title">Snap With</div>
            {SNAP_WITH_ENTRIES.map((w) => (
              <MenuItem
                key={w.id}
                label={w.label}
                checked={studio3d.snapWith === w.id}
                onClick={() => patch({ snapWith: w.id })}
              />
            ))}
          </>
        )}
      </HeaderMenu>
      <span className="m3d-vh-sep" />
      <button
        type="button"
        className={`m3d-vh-icon${studio3d.proportional ? " active" : ""}`}
        title="Proportional Editing (O): G / R / S also move nearby vertices (Edit Mode) or objects (Object Mode). Wheel or PageUp/PageDown resizes."
        aria-label="Proportional Editing"
        aria-pressed={studio3d.proportional}
        data-testid="m3d-proportional-toggle"
        onClick={() => patch({ proportional: !studio3d.proportional })}
      >
        <CircleDot size={13} />
      </button>
      <HeaderMenu
        label={falloffLabel(studio3d.proportionalFalloff)}
        title="Proportional falloff"
        align="right"
        testId="m3d-falloff-menu"
      >
        {() => (
          <>
            <div className="m3d-vh-menu-title">Falloff</div>
            {FALLOFF_ENTRIES.map((f) => (
              <MenuItem
                key={f.id}
                label={f.label}
                checked={studio3d.proportionalFalloff === f.id}
                onClick={() => patch({ proportionalFalloff: f.id })}
              />
            ))}
            <div className="m3d-vh-menu-sep" />
            <MenuItem
              label="Connected Only"
              hint="Alt+O"
              checked={studio3d.proportionalConnected}
              onClick={() => patch({ proportionalConnected: !studio3d.proportionalConnected })}
            />
            <label className="m3d-vh-field">
              <span>Size (px)</span>
              <input
                type="number"
                min={MIN_PROPORTIONAL_SIZE}
                max={MAX_PROPORTIONAL_SIZE}
                step={1}
                value={studio3d.proportionalSize}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    patch({
                      proportionalSize: Math.min(MAX_PROPORTIONAL_SIZE, Math.max(MIN_PROPORTIONAL_SIZE, v)),
                    });
                  }
                }}
              />
            </label>
          </>
        )}
      </HeaderMenu>
    </div>
  );
}

/** Live symmetry toggles (Mirror X / Y / Z): Edit Mode transforms and 3D Paint strokes. */
function SymmetryRow() {
  const studio3d = useEditorStore((s) => s.studio3d);
  const patch = useEditorStore((s) => s.patchStudio3D);
  return (
    <div className="m3d-vh-row" data-testid="m3d-symmetry-row">
      <span className="m3d-vh-label" title="Live symmetry">Mirror</span>
      {(["X", "Y", "Z"] as const).map((axis) => {
        const key = `mirror${axis}` as "mirrorX" | "mirrorY" | "mirrorZ";
        return (
          <button
            key={axis}
            type="button"
            className={`m3d-vh-icon${studio3d[key] ? " active" : ""}`}
            title={
              axis === "X"
                ? "Mirror X symmetry: Edit Mode G / R / S also move the mirrored vertices, and 3D Paint strokes are mirrored across the model's X plane"
                : `Mirror ${axis} symmetry: Edit Mode G / R / S also move the mirrored vertices across the ${axis} plane through the pivot`
            }
            aria-label={`Mirror ${axis}`}
            aria-pressed={studio3d[key]}
            data-testid={`m3d-mirror-${axis.toLowerCase()}-toggle`}
            onClick={() => patch({ [key]: !studio3d[key] })}
          >
            {axis}
          </button>
        );
      })}
    </div>
  );
}

/** Transform Orientation (Global / Local / Normal) and Pivot Point dropdowns. */
function TransformRow() {
  const studio3d = useEditorStore((s) => s.studio3d);
  const patch = useEditorStore((s) => s.patchStudio3D);
  return (
    <div className="m3d-vh-row" data-testid="m3d-transform-row">
      <HeaderMenu
        label={transformOrientationLabel(studio3d.transformOrientation)}
        title="Transform Orientation: the space X / Y / Z constraints use during G / R / S (press an axis again to switch to Local, or Normal in Edit Mode)"
        align="right"
        testId="m3d-orientation-menu"
      >
        {(close) => (
          <>
            <div className="m3d-vh-menu-title">Transform Orientation</div>
            {TRANSFORM_ORIENTATION_ENTRIES.map((o) => (
              <MenuItem
                key={o.id}
                label={o.label}
                hint={o.id === "normal" ? "Edit Mode" : undefined}
                checked={studio3d.transformOrientation === o.id}
                onClick={() => {
                  patch({ transformOrientation: o.id });
                  close();
                }}
              />
            ))}
          </>
        )}
      </HeaderMenu>
      <HeaderMenu
        label={pivotPointLabel(studio3d.pivotPoint)}
        title="Transform Pivot Point for R / S. Individual Origins rotates / scales each object (Object Mode) or connected island (Edit Mode) about its own center."
        align="right"
        testId="m3d-pivot-menu"
      >
        {(close) => (
          <>
            <div className="m3d-vh-menu-title">Pivot Point</div>
            {PIVOT_POINT_ENTRIES.map((p) => (
              <MenuItem
                key={p.id}
                label={p.label}
                checked={studio3d.pivotPoint === p.id}
                onClick={() => {
                  patch({ pivotPoint: p.id });
                  close();
                }}
              />
            ))}
          </>
        )}
      </HeaderMenu>
    </div>
  );
}

function AxisGizmo({ quat }: { quat: readonly [number, number, number, number] }) {
  const pts = gizmoAxisPoints(quat);
  const c = 30;
  const len = 18;
  const snap = (axis: GizmoAxis, negative: boolean) =>
    applyStudio3DCameraPreset(gizmoViewPreset(axis, negative));
  return (
    <svg
      className="m3d-axis-gizmo"
      viewBox="0 0 60 60"
      role="group"
      aria-label="View axis gizmo"
      data-testid="m3d-axis-gizmo"
    >
      <circle cx={c} cy={c} r={28} className="m3d-axis-bg" />
      {pts.map((p) => {
        const x = c + p.x * len;
        const y = c + p.y * len;
        const color = AXIS_COLORS[p.axis];
        const title = `${p.negative ? "-" : "+"}${p.axis.toUpperCase()}: snap view`;
        return (
          <g
            key={`${p.axis}${p.negative ? "-" : "+"}`}
            className="m3d-axis-end"
            onClick={() => snap(p.axis, p.negative)}
            data-testid={`m3d-axis-${p.negative ? "n" : "p"}${p.axis}`}
          >
            <title>{title}</title>
            {!p.negative && <line x1={c} y1={c} x2={x} y2={y} stroke={color} strokeWidth={1.5} />}
            <circle
              cx={x}
              cy={y}
              r={p.negative ? 4 : 6}
              fill={p.negative ? "var(--bg-panel)" : color}
              stroke={color}
              strokeWidth={1}
              opacity={p.z < -0.2 ? 0.55 : 1}
            />
            {!p.negative && (
              <text
                x={x}
                y={y}
                textAnchor="middle"
                dominantBaseline="central"
                className="m3d-axis-letter"
              >
                {p.axis.toUpperCase()}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export interface ViewportHeaderProps {
  nodeCount: number;
  triangleCount: number;
  isOrthoMode: boolean;
  vKeyHeld: boolean;
  camQuat: readonly [number, number, number, number];
  selectionLabel: string;
  onFrame: () => void;
}

/** Blender-style overlay for the low-poly 3D viewport: mode line, shading, views, axis gizmo. */
export function ViewportHeader({
  nodeCount,
  triangleCount,
  isOrthoMode,
  vKeyHeld,
  camQuat,
  selectionLabel,
  onFrame,
}: ViewportHeaderProps) {
  const studio3d = useEditorStore((s) => s.studio3d);
  const patchStudio3D = useEditorStore((s) => s.patchStudio3D);
  const modelVersion = useEditorStore((s) => s.model3dVersion);
  const gran = pixelEngine.model3d.selectionGranularity;
  const inModel = studio3d.subMode === "model";
  const modeLabel =
    gran === "object"
      ? "Object Mode"
      : `Edit Mode · ${gran.charAt(0).toUpperCase()}${gran.slice(1)}`;

  const applyView = (preset: Rotate3DCameraPreset) => {
    applyStudio3DCameraPreset(preset);
    if (preset.id !== "iso2to1" && studio3d.gridMode === "isometric") {
      patchStudio3D({ gridMode: "perspective", perspective: 0.35 });
    }
  };

  const activeId = pixelEngine.model3d.activeNodeId;
  const activeMesh = activeId ? pixelEngine.model3d.getNode(activeId)?.mesh : undefined;
  const meshStats = useMemo(
    () => (inModel && activeMesh ? computeMeshStats(activeMesh) : null),
    [inModel, activeMesh, modelVersion]
  );
  const meshStatsText = meshStats
    ? ` · V ${meshStats.verts} E ${meshStats.edges} F ${meshStats.faces} (${meshStats.quads}q ${meshStats.triFaces}t)`
    : "";
  const meshStatsTitle = meshStats
    ? `Active mesh: ${meshStats.verts} verts, ${meshStats.edges} edges, ${meshStats.faces} faces (${meshStats.quads} quads, ${meshStats.triFaces} triangles), ${meshStats.tris} render triangles`
    : selectionLabel;
  const counts = `${nodeCount} object${nodeCount === 1 ? "" : "s"} · ${triangleCount} tri${triangleCount === 1 ? "" : "s"}`;

  return (
    <>
      <div className="m3d-vh-left" onPointerDown={(e) => e.stopPropagation()}>
        {inModel ? (
          <HeaderMenu label={modeLabel} title="Object / Edit Mode (Tab)" testId="m3d-mode-badge">
            {(close) => (
              <>
                <MenuItem
                  label="Object Mode"
                  hint="Tab"
                  checked={!isEditMode()}
                  onClick={() => {
                    exitEditMode();
                    close();
                  }}
                />
                {(["vertex", "edge", "face"] as const).map((g, i) => (
                  <MenuItem
                    key={g}
                    label={`Edit · ${g.charAt(0).toUpperCase()}${g.slice(1)}`}
                    hint={String(i + 1)}
                    checked={gran === g}
                    onClick={() => {
                      if (isEditMode()) setEditGranularity(g);
                      else enterEditMode(g);
                      close();
                    }}
                  />
                ))}
              </>
            )}
          </HeaderMenu>
        ) : (
          <span className="m3d-vh-static">
            {studio3d.subMode.toUpperCase()}
            {gran !== "object" ? ` / ${gran.toUpperCase()}` : ""}
          </span>
        )}
        <span className="m3d-vh-stats" data-testid="m3d-selection-count" title={`${selectionLabel}${meshStats ? ` — ${meshStatsTitle}` : ""}`}>
          · {counts}{meshStatsText}
        </span>
        {studio3d.localViewNodeIds && (
          <span className="m3d-vh-chip m3d-vh-chip-local" data-testid="m3d-local-view-chip" title="Local View: only the selected objects are shown (press / to restore)">
            <span>Local View</span>
          </span>
        )}
        {vKeyHeld && (
          <span className="m3d-vh-chip">
            <Magnet size={11} />
            <span>V: Vertex Snap</span>
          </span>
        )}
      </div>

      <div className="m3d-vh-right" onPointerDown={(e) => e.stopPropagation()}>
        <div className="m3d-vh-row">
          <HeaderMenu
            label={shadingButtonLabel(studio3d.shadingMode, studio3d.wireframeOverlay)}
            title="Viewport Shading"
            align="right"
            testId="m3d-shading-menu"
          >
            {(close) => (
              <>
                {SHADING_MENU_ENTRIES.map((e) =>
                  e.overlay ? (
                    <MenuItem
                      key={e.id}
                      label="Wire overlay"
                      checked={studio3d.wireframeOverlay}
                      onClick={() => patchStudio3D({ wireframeOverlay: !studio3d.wireframeOverlay })}
                    />
                  ) : (
                    <MenuItem
                      key={e.id}
                      label={e.label}
                      checked={studio3d.shadingMode === e.id}
                      onClick={() => {
                        patchStudio3D({ shadingMode: e.id as typeof studio3d.shadingMode });
                        close();
                      }}
                    />
                  )
                )}
                <div className="m3d-vh-menu-sep" />
                <MenuItem
                  label="Cavity"
                  hint="solid edge highlights"
                  checked={studio3d.cavity}
                  onClick={() => patchStudio3D({ cavity: !studio3d.cavity })}
                />
                <MenuItem
                  label="X-Ray"
                  hint="Alt+Z"
                  checked={studio3d.xray}
                  onClick={() => patchStudio3D({ xray: !studio3d.xray })}
                />
                <MenuItem
                  label="Face Orientation"
                  hint="blue front, red back"
                  checked={studio3d.faceOrientation}
                  onClick={() => patchStudio3D({ faceOrientation: !studio3d.faceOrientation })}
                />
              </>
            )}
          </HeaderMenu>
          <button
            type="button"
            className={`m3d-vh-icon${studio3d.cullBackfacesInView ? " active" : ""}`}
            title="See-Through (hide back-facing walls)"
            aria-label="See-Through"
            aria-pressed={studio3d.cullBackfacesInView}
            onClick={() => patchStudio3D({ cullBackfacesInView: !studio3d.cullBackfacesInView })}
          >
            {studio3d.cullBackfacesInView ? <EyeOff size={13} /> : <Eye size={13} />}
          </button>
          <button
            type="button"
            className={`m3d-vh-icon${studio3d.xray ? " active" : ""}`}
            title="X-Ray (Alt+Z): see through meshes and select back-side elements"
            aria-label="X-Ray"
            aria-pressed={studio3d.xray}
            data-testid="m3d-xray-toggle"
            onClick={() => patchStudio3D({ xray: !studio3d.xray })}
          >
            <ScanLine size={13} />
          </button>
          <span className="m3d-vh-sep" />
          <HeaderMenu label="Views" title="Camera views" align="right" testId="m3d-views-menu">
            {(close) => (
              <>
                {VIEW_MENU_ENTRIES.map((v) => (
                  <MenuItem
                    key={v.id}
                    label={v.label}
                    onClick={() => {
                      applyView(v.preset);
                      close();
                    }}
                  />
                ))}
                <div className="m3d-vh-menu-sep" />
                <MenuItem
                  label="Frame Selected"
                  hint="F"
                  onClick={() => {
                    onFrame();
                    close();
                  }}
                />
                <MenuItem
                  label="UV Drawer"
                  checked={studio3d.uvDrawerOpen}
                  onClick={() => {
                    patchStudio3D({ uvDrawerOpen: !studio3d.uvDrawerOpen });
                    close();
                  }}
                />
              </>
            )}
          </HeaderMenu>
          <button
            type="button"
            className="m3d-vh-btn"
            title="Toggle Perspective / Orthographic Camera (Numpad 5)"
            data-testid="m3d-persp-toggle"
            onClick={() => patchStudio3D(projectionTogglePatch(isOrthoMode))}
          >
            {isOrthoMode ? "Ortho" : "Persp"}
          </button>
        </div>
        {inModel && <EditAssistRow />}
        {inModel && <TransformRow />}
        {(inModel || studio3d.subMode === "paint") && <SymmetryRow />}
        <AxisGizmo quat={camQuat} />
      </div>
    </>
  );
}
