import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { useEditorStore } from "../../store/editorStore";

/** Single "Symmetry: Off ▾" dropdown replacing the X / Y / Diag / Radial chips. */
export function SymmetryMenu() {
  const symmetryX = useEditorStore((s) => s.symmetryX);
  const toggleSymmetryX = useEditorStore((s) => s.toggleSymmetryX);
  const symmetryY = useEditorStore((s) => s.symmetryY);
  const toggleSymmetryY = useEditorStore((s) => s.toggleSymmetryY);
  const symmetryAxisX = useEditorStore((s) => s.symmetryAxisX);
  const setSymmetryAxisX = useEditorStore((s) => s.setSymmetryAxisX);
  const symmetryAxisY = useEditorStore((s) => s.symmetryAxisY);
  const setSymmetryAxisY = useEditorStore((s) => s.setSymmetryAxisY);
  const symmetryDiag45 = useEditorStore((s) => s.symmetryDiag45);
  const toggleSymmetryDiag45 = useEditorStore((s) => s.toggleSymmetryDiag45);
  const symmetryDiag135 = useEditorStore((s) => s.symmetryDiag135);
  const toggleSymmetryDiag135 = useEditorStore((s) => s.toggleSymmetryDiag135);
  const symmetryRadial = useEditorStore((s) => s.symmetryRadial);
  const setSymmetryRadial = useEditorStore((s) => s.setSymmetryRadial);
  const canvasWidth = useEditorStore((s) => s.canvasWidth);
  const canvasHeight = useEditorStore((s) => s.canvasHeight);

  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const modes: string[] = [];
  if (symmetryX) modes.push("X");
  if (symmetryY) modes.push("Y");
  if (symmetryDiag45) modes.push("\\");
  if (symmetryDiag135) modes.push("/");
  if (symmetryRadial >= 2) modes.push(`${symmetryRadial}×`);
  const anyOn = modes.length > 0;

  const effectiveAxisX = symmetryAxisX ?? canvasWidth / 2;
  const effectiveAxisY = symmetryAxisY ?? canvasHeight / 2;
  const axisShifted = symmetryAxisX !== null || symmetryAxisY !== null;

  const item = (on: boolean, label: string, title: string, onClick: () => void) => (
    <button
      type="button"
      className="menu-dropdown-item"
      role="menuitemcheckbox"
      aria-checked={on}
      title={title}
      onClick={onClick}
    >
      <span className="menu-check">
        <span className="menu-check-box">{on && <Check size={11} />}</span>
        <span>{label}</span>
      </span>
    </button>
  );

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`toggle-chip ${anyOn ? "active" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Symmetry modes"
        onClick={() => {
          const r = btnRef.current?.getBoundingClientRect();
          if (r) setPos({ left: r.left, top: r.bottom + 2 });
          setOpen((v) => !v);
        }}
      >
        <span>Symmetry: {anyOn ? modes.join(" ") : "Off"}</span>
        <ChevronDown size={11} />
      </button>
      {open && (
        <div
          ref={menuRef}
          className="menu-dropdown symmetry-menu"
          role="menu"
          style={{ position: "fixed", left: pos.left, top: pos.top, zIndex: 60 }}
        >
          {item(symmetryX, "Mirror X", "Mirror horizontally across symmetry X axis", toggleSymmetryX)}
          {item(symmetryY, "Mirror Y", "Mirror vertically across symmetry Y axis", toggleSymmetryY)}
          {item(symmetryDiag45, "Diagonal \\", "Diagonal 45° symmetry", toggleSymmetryDiag45)}
          {item(symmetryDiag135, "Diagonal /", "Diagonal 135° symmetry", toggleSymmetryDiag135)}
          <div className="menu-dropdown-sep" />
          <label className="option-label symmetry-menu-row" title="Radial symmetry segments">
            <span>Radial</span>
            <select
              className="palette-select"
              style={{ flex: "0 0 auto", width: "auto" }}
              value={symmetryRadial}
              onChange={(e) => setSymmetryRadial(Number(e.target.value))}
            >
              <option value={0}>Off</option>
              {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => (
                <option key={n} value={n}>
                  {n}×
                </option>
              ))}
            </select>
          </label>
          {anyOn && (
            <>
              <div className="symmetry-menu-row">
                <label className="option-label" title="Symmetry X axis">
                  <span>AX</span>
                  <input
                    type="number"
                    className="draw-axis-input"
                    step={0.5}
                    value={effectiveAxisX}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) setSymmetryAxisX(v);
                    }}
                  />
                </label>
                <label className="option-label" title="Symmetry Y axis">
                  <span>AY</span>
                  <input
                    type="number"
                    className="draw-axis-input"
                    step={0.5}
                    value={effectiveAxisY}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) setSymmetryAxisY(v);
                    }}
                  />
                </label>
              </div>
              {axisShifted && (
                <button
                  type="button"
                  className="menu-dropdown-item"
                  title="Reset symmetry axes to canvas center"
                  onClick={() => {
                    setSymmetryAxisX(null);
                    setSymmetryAxisY(null);
                  }}
                >
                  <span>Center axes</span>
                </button>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
