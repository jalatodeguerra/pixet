// Focus mode key routing. Pure so it can be unit tested with `node --test`.

/** Fallback chord that toggles focus mode everywhere, including where Tab is taken. */
export const FOCUS_MODE_FALLBACK_CHORD = "ctrl+.";

export interface FocusKeyContext {
  workspace: string;
  /** studio3d.workspaceKind, only meaningful in the 3D Studio. */
  workspaceKind?: string;
  /** studio3d.subMode, only meaningful in the low-poly 3D Studio. */
  subMode?: string;
}

/**
 * Tab is the Object/Edit Mode toggle in the low-poly 3D Model mode, so focus mode must not
 * claim it there. Every other chord (and Tab in every other mode) is free.
 */
export function focusChordIsReserved(chord: string, ctx: FocusKeyContext): boolean {
  return (
    chord === "tab" &&
    ctx.workspace === "studio3d" &&
    ctx.workspaceKind === "lowpoly3d" &&
    ctx.subMode === "model"
  );
}
