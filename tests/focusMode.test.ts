import assert from "node:assert/strict";
import test from "node:test";
import { CommandRegistry } from "../src/engine/config/commands.ts";
import {
  FOCUS_MODE_FALLBACK_CHORD,
  focusChordIsReserved,
} from "../src/engine/config/focusMode.ts";
import { PIXET_DEFAULT_KEYBINDINGS } from "../src/engine/config/keybindings.ts";
import { useEditorStore } from "../src/store/editorStore.ts";

test("Tab is reserved only in the low-poly 3D Model mode", () => {
  const model = { workspace: "studio3d", workspaceKind: "lowpoly3d", subMode: "model" };
  assert.equal(focusChordIsReserved("tab", model), true);
  assert.equal(focusChordIsReserved(FOCUS_MODE_FALLBACK_CHORD, model), false);
  assert.equal(focusChordIsReserved("tab", { ...model, subMode: "paint" }), false);
  assert.equal(focusChordIsReserved("tab", { workspace: "draw" }), false);
  assert.equal(focusChordIsReserved("tab", { workspace: "rig" }), false);
});

test("focus command resolves from Tab and the Ctrl+. fallback in every workspace", () => {
  const reg = new CommandRegistry();
  reg.register({
    id: "view.focusMode",
    title: "View: Toggle Focus Mode",
    category: "View",
    scope: "global",
    chord: PIXET_DEFAULT_KEYBINDINGS["view.focusMode"],
    aliases: [FOCUS_MODE_FALLBACK_CHORD],
    run: () => {},
  });
  for (const workspace of ["draw", "tiles", "rig", "studio3d", "nodes", "data"] as const) {
    assert.equal(reg.resolve("tab", { workspace }, {})?.id, "view.focusMode");
    assert.equal(reg.resolve("ctrl+.", { workspace }, {})?.id, "view.focusMode");
  }
});

test("focus mode store toggle is session state", () => {
  const st = useEditorStore.getState();
  assert.equal(st.focusMode, false);
  st.toggleFocusMode();
  assert.equal(useEditorStore.getState().focusMode, true);
  st.setFocusMode(false);
  assert.equal(useEditorStore.getState().focusMode, false);
});
