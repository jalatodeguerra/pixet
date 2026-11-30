import type { ReactNode } from "react";
import {
  Crosshair,
  History,
  Image as ImageIcon,
  Layers,
  Palette,
} from "lucide-react";
import {
  PANEL_TITLES,
  resolveSidebarTab,
  sidebarTabPanels,
  type PanelId,
} from "../../engine/ui/panelLayout";
import { useEditorStore } from "../../store/editorStore";

const TAB_ICONS: Partial<Record<PanelId, ReactNode>> = {
  "color-palette": <Palette size={15} />,
  layers: <Layers size={15} />,
  reference: <ImageIcon size={15} />,
  history: <History size={15} />,
  "game-data": <Crosshair size={15} />,
};

/** Vertical icon tab strip for the Draw sidebar (one panel visible at a time). */
export function DrawSidebarTabs() {
  const dockedPanelOrder = useEditorStore((s) => s.dockedPanelOrder);
  const detachedPanels = useEditorStore((s) => s.detachedPanels);
  const hiddenPanels = useEditorStore((s) => s.hiddenPanels);
  const panelSides = useEditorStore((s) => s.panelSides);
  const sidebarTabs = useEditorStore((s) => s.sidebarTabs);
  const setSidebarTab = useEditorStore((s) => s.setSidebarTab);

  const layout = { dockedPanelOrder, detachedPanels, hiddenPanels, panelSides, sidebarTabs };
  const tabs = sidebarTabPanels(layout, "draw");
  const active = resolveSidebarTab(layout, "draw");

  return (
    <div
      className="m3d-props-tabs draw-sidebar-tabs"
      role="tablist"
      aria-orientation="vertical"
      aria-label="Panel tabs"
    >
      {tabs.map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={id === active}
          className={`m3d-props-tab${id === active ? " active" : ""}`}
          title={PANEL_TITLES[id]}
          aria-label={PANEL_TITLES[id]}
          data-tab={id}
          onClick={() => setSidebarTab("draw", id)}
        >
          {TAB_ICONS[id] ?? <Palette size={15} />}
        </button>
      ))}
    </div>
  );
}
