import type { ReactNode } from "react";
import {
  Box,
  ChevronDown,
  ChevronRight,
  Film,
  Globe,
  Image as ImageIcon,
  Package,
  Palette,
  Settings2,
  Triangle,
  Wrench,
} from "lucide-react";
import { useEditorStore } from "../../store/editorStore";
import {
  PROPERTIES_TAB_GROUPS,
  PROPERTIES_TAB_LABELS,
  type PropertiesTabId,
} from "../../engine/ui/propertiesTabs.ts";

const TAB_ICONS: Record<PropertiesTabId, ReactNode> = {
  tool: <Settings2 size={16} />,
  scene: <Globe size={16} />,
  object: <Box size={16} />,
  modifiers: <Wrench size={16} />,
  sprite: <ImageIcon size={16} />,
  data: <Triangle size={16} />,
  material: <Palette size={16} />,
  animation: <Film size={16} />,
  output: <Package size={16} />,
};

/** Vertical icon tab strip on the left edge of the Properties editor. */
export function PropertiesTabStrip({
  visible,
  active,
  onSelect,
}: {
  visible: PropertiesTabId[];
  active: PropertiesTabId;
  onSelect: (tab: PropertiesTabId) => void;
}) {
  return (
    <div className="m3d-props-tabs" role="tablist" aria-orientation="vertical" aria-label="Properties tabs">
      {PROPERTIES_TAB_GROUPS.map((group, gi) => {
        const tabs = group.filter((t) => visible.includes(t));
        if (tabs.length === 0) return null;
        return (
          <div className="m3d-props-tab-group" key={gi}>
            {tabs.map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={t === active}
                className={`m3d-props-tab${t === active ? " active" : ""}`}
                title={PROPERTIES_TAB_LABELS[t]}
                aria-label={PROPERTIES_TAB_LABELS[t]}
                data-tab={t}
                onClick={() => onSelect(t)}
              >
                {TAB_ICONS[t]}
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** Collapsible Properties section; collapsed state persists with the panel layout. */
export function PropSection({
  id,
  title,
  badge,
  actions,
  testId,
  children,
}: {
  id: string;
  title: string;
  badge?: ReactNode;
  actions?: ReactNode;
  testId?: string;
  children: ReactNode;
}) {
  const collapsed = useEditorStore((s) => s.properties.collapsed[id] === true);
  const toggle = useEditorStore((s) => s.togglePropertiesSection);
  return (
    <div className="m3d-section m3d-prop-section" data-testid={testId} data-collapsed={collapsed}>
      <div className="m3d-section-header">
        <button
          type="button"
          className="m3d-prop-section-toggle"
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? "Expand" : "Collapse"} ${title} section`}
          onClick={() => toggle(id)}
        >
          {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          <span>{title}</span>
        </button>
        {badge !== undefined && <span className="m3d-badge-mono">{badge}</span>}
        {actions}
      </div>
      {!collapsed && children}
    </div>
  );
}
