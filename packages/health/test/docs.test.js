import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { report } from "../src/engine.js";
import { panel, STATES, WINDOWS } from "../src/view.js";
import { PROVIDERS } from "../src/providers.js";
import { T3_TARGETS } from "../src/t3-launcher.js";
import { DELEGATES, DIFF_MAX_BYTES, REVIEW_KINDS } from "../src/delegate.js";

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

const FLEET_GUIDE = new URL("../../../docs/fleet-map.md", import.meta.url);
const DOCS_INDEX = new URL("../../../docs/README.md", import.meta.url);

test("the fleet map guide names every command, flag, state, window and key the window shows", async () => {
  const guide = await readFile(FLEET_GUIDE, "utf8");
  const shown = [
    "tracefleet-health fleet",
    "tracefleet-health replay",
    "--window",
    "--watch",
    "--interval",
    "--json",
    "--from",
    "--to",
    "--at",
    "--cursor",
    "--incident",
    "--text",
    ...Object.values(STATES).map((state) => state.pill),
    ...Object.keys(WINDOWS),
    "running",
    "stuck",
    "finished",
    "failed",
    "Active sessions",
    "Recent activity",
    "Replay · cursor C of N",
    "Whole history",
    "Live",
    "Earlier",
    "Later",
    "Left",
    "Right",
    "Space",
    "canary",
  ];
  const missing = shown.filter((words) => !guide.includes(words));
  assert.deepEqual(missing, [], `docs/fleet-map.md does not mention: ${missing.join(", ")}`);
});

test("the docs index links the fleet map guide", async () => {
  const index = await readFile(DOCS_INDEX, "utf8");
  assert.match(index, /\[Fleet map and replay\]\(fleet-map\.md\)/);
});

test("the T3 task guide names every provider mapping, and the docs index links it", async () => {
  const guide = await readFile(new URL("../../../docs/t3-tasks.md", import.meta.url), "utf8");
  for (const { id, name } of PROVIDERS) {
    const { instance, model } = T3_TARGETS[id];
    assert.ok(guide.includes(`| ${name} | \`${instance}\` | \`${model}\` |`), `${name} row`);
  }
  assert.match(await readFile(DOCS_INDEX, "utf8"), /\[New T3 task\]\(t3-tasks\.md\)/);
});

test("the hand off guide names every command, review kind, CLI and limit, and the docs index links it", async () => {
  const guide = await readFile(new URL("../../../docs/handoff-and-delegation.md", import.meta.url), "utf8");
  for (const { id, name } of PROVIDERS) assert.ok(guide.includes(`| ${name} | \`${DELEGATES[id].cli}\` |`), `${name} row`);
  const shown = ["t3-threads", "t3-handoff", "delegate-targets", "delegate --provider", "--dry-run", "--notes", "--next", "--base", "--prompt", `${DIFF_MAX_BYTES / 1024} KiB`, "tracefleet/handoffs/", "tracefleet/delegations/"];
  assert.deepEqual(shown.filter((words) => !guide.includes(words)), []);
  const app = await readFile(new URL("../../../apps/fleet-health/src/ProviderState.js", import.meta.url), "utf8");
  for (const kind of Object.keys(REVIEW_KINDS)) {
    const label = new RegExp(`case "${kind}":\\s+return qsTr\\("([^"]+)"\\)`).exec(app)?.[1];
    assert.ok(label && guide.includes(`**${label}**`), kind);
  }
  assert.match(await readFile(DOCS_INDEX, "utf8"), /\[Hand off and review\]\(handoff-and-delegation\.md\)/);
});
