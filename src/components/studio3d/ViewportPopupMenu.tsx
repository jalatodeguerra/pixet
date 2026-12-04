import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { pixelEngine } from "../../engine/document/PixelEngine";
import {
  clampMenuPosition,
  contextMenuEntries,
  tidyMenuEntries,
  type QuickMenuEntry,
} from "../../engine/model3d/contextMenus";
import { PRIMITIVE_CATALOG, STARTER_TEMPLATE_CATALOG } from "../../engine/model3d/primitives";
import { SHADING_MENU_ENTRIES } from "../../engine/model3d/studio3dViewOptions";
import { useEditorStore } from "../../store/editorStore";
import {
  MODEL_OPERATORS,
  addGroupObject,
  addPrimitiveObject,
  addStarterTemplate,
  isOperatorAvailable,
} from "./modelOperators";
import { pickAndImportModel } from "./importModelActions";
import { addSpriteFromDraw } from "./spriteObjects";
import { useViewportPopup, type ViewportPopupKind } from "./viewportPopups";

const OPERATOR_BY_ID = new Map(MODEL_OPERATORS.map((op) => [op.id, op]));

/** Menu ids that open another quick menu at the same spot instead of running. */
const SUBMENU_OPS: Record<string, ViewportPopupKind> = {
  addMenu: "add",
  shadingMenu: "shading",
  delete: "delete",
  merge: "merge",
  extrudeMenu: "extrude",
  applyMenu: "apply",
  originMenu: "origin",
  unwrapMenu: "unwrap",
  edgeMenu: "edgeMenu",
};

/** Operator ids listed by the X / M / Alt+E menus (a null is a separator). */
type OperatorMenuKind = "delete" | "merge" | "extrude" | "apply" | "origin" | "unwrap" | "edgeMenu";

const OP_MENUS: Record<OperatorMenuKind, { title: string; ids: Array<string | null> }> = {
  delete: {
    title: "Delete",
    ids: [
      "deleteVertices",
      "deleteEdges",
      "deleteFaces",
      "deleteOnlyFaces",
      null,
      "dissolveVertices",
      "dissolveEdges",
      "dissolveFaces",
    ],
  },
  merge: {
    title: "Merge",
    ids: ["mergeCenter", "mergeFirst", "mergeLast", "mergeCollapse", null, "mergeByDistance"],
  },
  extrude: {
    title: "Extrude",
    ids: ["extrudeNormals", "extrudeIndividual"],
  },
  apply: {
    title: "Apply",
    ids: ["applyLocation", "applyRotation", "applyScale", null, "applyAll"],
  },
  origin: {
    title: "Set Origin",
    ids: ["originGeometry", "originBottom", null, "geometryToOrigin"],
  },
  unwrap: {
    title: "UV Unwrap",
    ids: [
      "uvUnwrap",
      "uvSmart",
      "uvCube",
      "uvView",
      "uvFollowActive",
      null,
      "uvNormalizeDensity",
      "uvSnapPixels",
      null,
      "markSeam",
      "clearSeam",
      "clearAllSeams",
    ],
  },
  edgeMenu: {
    title: "Edge",
    ids: ["markSeam", "clearSeam", "clearAllSeams"],
  },
};

function Item({
  label,
  hint,
  checked,
  showCheck,
  onClick,
  testId,
}: {
  label: string;
  hint?: string;
  checked?: boolean;
  showCheck?: boolean;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`m3d-vh-item${checked ? " checked" : ""}`}
      data-testid={testId}
      onClick={onClick}
    >
      {showCheck && <span className="m3d-vh-check">{checked ? <Check size={11} /> : null}</span>}
      <span className="m3d-vh-item-label">{label}</span>
      {hint && <span className="m3d-vh-item-hint">{hint}</span>}
    </button>
  );
}

function Header({ label }: { label: string }) {
  return <div className="m3d-qm-header">{label}</div>;
}

function Sep() {
  return <div className="m3d-vh-menu-sep" />;
}

function ContextMenuBody({ close, reopen }: { close: () => void; reopen: (k: ViewportPopupKind) => void }) {
  const mode = pixelEngine.model3d.selectionGranularity;
  const entries: QuickMenuEntry[] = tidyMenuEntries(
    contextMenuEntries(mode).filter((e) => {
      if (e.kind !== "op") return true;
      const op = OPERATOR_BY_ID.get(e.id);
      return !!op && isOperatorAvailable(op);
    })
  );
  return (
    <>
      {entries.map((e, i) => {
        if (e.kind === "separator") return <Sep key={`s${i}`} />;
        if (e.kind === "header") return <Header key={`h${i}`} label={e.label} />;
        const op = OPERATOR_BY_ID.get(e.id);
        if (!op) return null;
        const sub = SUBMENU_OPS[op.id];
        return (
          <Item
            key={op.id}
            label={op.title}
            hint={op.shortcut || undefined}
            testId={`m3d-ctx-${op.id}`}
            onClick={() => {
              if (sub) {
                reopen(sub);
                return;
              }
              close();
              op.run();
            }}
          />
        );
      })}
    </>
  );
}

function AddMenuBody({ close }: { close: () => void }) {
  const run = (fn: () => void) => () => {
    close();
    fn();
  };
  return (
    <>
      <Header label="Add" />
      {PRIMITIVE_CATALOG.map((p) => (
        <Item
          key={p.kind}
          label={p.label}
          testId={`m3d-add-${p.kind}`}
          onClick={run(() => addPrimitiveObject(p.kind))}
        />
      ))}
      <Sep />
      <Item label="Sprite from Draw" onClick={run(() => addSpriteFromDraw())} />
      <Item label="Group" onClick={run(addGroupObject)} />
      <Sep />
      <Item label="Import 3D Model…" hint=".glb .gltf .obj" testId="m3d-add-import" onClick={run(pickAndImportModel)} />
      <Sep />
      <Header label="Templates" />
      {STARTER_TEMPLATE_CATALOG.map((t) => (
        <Item key={t.kind} label={t.label} onClick={run(() => addStarterTemplate(t.kind))} />
      ))}
    </>
  );
}

/** X (Delete), M (Merge), Alt+E (Extrude), Ctrl+A (Apply) and Set Origin menus: a titled list of operators. */
function OperatorMenuBody({ kind, close }: { kind: OperatorMenuKind; close: () => void }) {
  const menu = OP_MENUS[kind];
  return (
    <>
      <Header label={menu.title} />
      {menu.ids.map((id, i) => {
        if (id === null) return <Sep key={`s${i}`} />;
        const op = OPERATOR_BY_ID.get(id);
        if (!op) return null;
        return (
          <Item
            key={id}
            label={op.title}
            testId={`m3d-${kind}-${id}`}
            onClick={() => {
              close();
              op.run();
            }}
          />
        );
      })}
    </>
  );
}

function ShadingMenuBody({ close }: { close: () => void }) {
  const studio3d = useEditorStore((s) => s.studio3d);
  const patch = useEditorStore((s) => s.patchStudio3D);
  return (
    <>
      <Header label="Shading" />
      {SHADING_MENU_ENTRIES.map((e) =>
        e.overlay ? (
          <Item
            key={e.id}
            label="Wire overlay"
            showCheck
            checked={studio3d.wireframeOverlay}
            onClick={() => {
              patch({ wireframeOverlay: !studio3d.wireframeOverlay });
              close();
            }}
          />
        ) : (
          <Item
            key={e.id}
            label={e.label}
            showCheck
            checked={studio3d.shadingMode === e.id}
            testId={`m3d-shade-${e.id}`}
            onClick={() => {
              patch({ shadingMode: e.id as typeof studio3d.shadingMode });
              close();
            }}
          />
        ),
      )}
      <Sep />
      <Item
        label="Cavity"
        hint="solid edge highlights"
        showCheck
        checked={studio3d.cavity}
        testId="m3d-shade-cavity"
        onClick={() => {
          patch({ cavity: !studio3d.cavity });
          close();
        }}
      />
      <Item
        label="X-Ray"
        hint="Alt+Z"
        showCheck
        checked={studio3d.xray}
        testId="m3d-shade-xray"
        onClick={() => {
          patch({ xray: !studio3d.xray });
          close();
        }}
      />
      <Item
        label="Face Orientation"
        showCheck
        checked={studio3d.faceOrientation}
        testId="m3d-shade-faceOrientation"
        onClick={() => {
          patch({ faceOrientation: !studio3d.faceOrientation });
          close();
        }}
      />
    </>
  );
}

/**
 * Blender-style quick menus over the 3D viewport, opened at the mouse:
 * right-click (mode-aware context menu), Shift+A (Add), Z (Shading), X (Delete), M (Merge),
 * Alt+E (Extrude), Ctrl+A (Apply) and Set Origin.
 * Esc or a click outside closes; arrow keys move between items, Enter runs one.
 */
export function ViewportPopupMenu() {
  const popup = useViewportPopup((s) => s.popup);
  const close = useViewportPopup((s) => s.close);
  const open = useViewportPopup((s) => s.open);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<[number, number] | null>(null);

  useLayoutEffect(() => {
    setPos(null);
  }, [popup]);

  useLayoutEffect(() => {
    if (!popup || pos) return;
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos(clampMenuPosition(popup.x + 2, popup.y + 2, r.width, r.height, window.innerWidth, window.innerHeight));
    const first = el.querySelector<HTMLButtonElement>("button[role=menuitem]");
    first?.focus({ preventScroll: true });
  }, [popup, pos]);

  useEffect(() => {
    if (!popup) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    // Capture so the global keymap (G, X, Tab, ...) never sees keys while a menu is open.
    const onKey = (e: KeyboardEvent) => {
      const el = ref.current;
      if (!el) return;
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const items = [...el.querySelectorAll<HTMLButtonElement>("button[role=menuitem]")];
        if (items.length === 0) return;
        const idx = items.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          e.key === "ArrowDown"
            ? (idx + 1 + items.length) % items.length
            : (idx - 1 + items.length * 2) % items.length;
        items[next].focus({ preventScroll: true });
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        const active = document.activeElement;
        if (active instanceof HTMLButtonElement && el.contains(active)) active.click();
        return;
      }
      if (e.key !== "Tab") e.preventDefault();
    };
    const onBlur = () => close();
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [popup, close]);

  if (!popup) return null;
  const reopen = (kind: ViewportPopupKind) => open(kind, popup.x, popup.y);
  let body: ReactNode;
  if (popup.kind === "context") body = <ContextMenuBody close={close} reopen={reopen} />;
  else if (popup.kind === "add") body = <AddMenuBody close={close} />;
  else if (popup.kind in OP_MENUS) {
    body = <OperatorMenuBody kind={popup.kind as OperatorMenuKind} close={close} />;
  } else body = <ShadingMenuBody close={close} />;

  return (
    <div
      ref={ref}
      className="m3d-quick-menu"
      role="menu"
      data-testid={`m3d-quick-menu-${popup.kind}`}
      style={{
        left: pos ? pos[0] : popup.x,
        top: pos ? pos[1] : popup.y,
        visibility: pos ? "visible" : "hidden",
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {body}
    </div>
  );
}
