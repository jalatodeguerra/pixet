import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import {
  LAST_OP_FIELDS,
  LAST_OP_TITLES,
  getLastOperation,
  rerunLastOperation,
} from "../../engine/model3d/lastOperation";
import { isEditMode } from "../../engine/model3d/editMode";
import { useEditorStore } from "../../store/editorStore";

/**
 * Blender-style "Adjust Last Operation" panel (bottom-left of the viewport).
 * Shown after a confirmed extrude / inset / bevel / loop cut / spin; editing a value undoes the
 * operator and re-runs it from the pre-op state.
 */
export function LastOperationPanel() {
  // Any model change (including undo / redo) re-evaluates whether the operator is still the last step.
  useEditorStore((s) => s.model3dVersion);
  const [collapsed, setCollapsed] = useState(false);
  const op = isEditMode() ? getLastOperation() : null;
  if (!op) return null;
  const fields = LAST_OP_FIELDS[op.kind];
  return (
    <div className="m3d-lastop" data-testid="m3d-lastop">
      <button
        type="button"
        className="m3d-lastop-head"
        onClick={() => setCollapsed((c) => !c)}
        title="Last Operation: edit the parameters to redo it"
      >
        {collapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
        <span>{LAST_OP_TITLES[op.kind]}</span>
      </button>
      {!collapsed && (
        <div className="m3d-lastop-body">
          {fields.map((f) => (
            <label key={f.key} className="m3d-lastop-row">
              <span>{f.unit === "" ? f.label : `${f.label} (${f.unit ?? "px"})`}</span>
              {f.options ? (
                <select
                  className="m3d-select"
                  value={Math.round(op.params[f.key] ?? 0)}
                  title="Re-runs the operator"
                  onKeyDown={(e) => e.stopPropagation()}
                  onChange={(e) => rerunLastOperation({ [f.key]: Number(e.target.value) })}
                >
                  {f.options.map((label, i) => (
                    <option key={label} value={i}>
                      {label}
                    </option>
                  ))}
                </select>
              ) : (
              <input
                key={`${op.kind}-${f.key}-${op.params[f.key] ?? 0}`}
                type="number"
                className="m3d-num-input"
                step={f.step}
                min={f.min}
                max={f.max}
                defaultValue={op.params[f.key] ?? 0}
                title="Enter or click away to re-run"
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  e.stopPropagation();
                }}
                onBlur={(e) => {
                  const v = Number(e.target.value);
                  if (e.target.value === "" || !Number.isFinite(v)) return;
                  let next = f.min !== undefined ? Math.max(f.min, v) : v;
                  if (f.max !== undefined) next = Math.min(f.max, next);
                  if (f.integer) next = Math.round(next);
                  if (next !== (op.params[f.key] ?? 0)) rerunLastOperation({ [f.key]: next });
                }}
              />
              )}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
