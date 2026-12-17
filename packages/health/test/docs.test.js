import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { report } from "../src/engine.js";
import { panel, STATES, WINDOWS } from "../src/view.js";

const GUIDE = new URL("../../../docs/reading-the-panel.md", import.meta.url);

test("the panel guide names every state, window and detail label the panel shows", async () => {
  const guide = await readFile(GUIDE, "utf8");
  const view = panel(report([], Date.now(), WINDOWS["15m"].ms), { window: "15m" });
  const shown = [
    ...Object.values(STATES).map((state) => state.pill),
    ...Object.keys(WINDOWS),
    ...view.providers[0].details.flatMap((detail) => [detail.label, detail.help]),
    view.title,
    "Normal range",
    "Details",
    "Switch",
  ];
  const missing = shown.filter((words) => !guide.includes(words));
  assert.deepEqual(missing, [], `docs/reading-the-panel.md does not mention: ${missing.join(", ")}`);
});
