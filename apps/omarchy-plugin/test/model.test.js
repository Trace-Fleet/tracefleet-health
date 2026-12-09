import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../tracefleet.health/Model.js", import.meta.url), "utf8");
const Model = vm.runInNewContext(`${source}\n({ parseStatus, colorRole, dot })`);

function status(providers, extra = {}) {
  return JSON.stringify({ at: "2026-12-08T12:00:00Z", demo: false, class: "green", providers, ...extra });
}

test("parseStatus keeps each provider's text, tooltip and status", () => {
  const result = Model.parseStatus(
    status([{ provider: "anthropic", text: "anthropic", tooltip: "anthropic: amber\nhaiku amber", class: "amber" }], { demo: true }),
  );
  assert.equal(result.ok, true);
  assert.equal(result.demo, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.providers)), [
    { provider: "anthropic", text: "anthropic", tooltip: "anthropic: amber\nhaiku amber", status: "amber" },
  ]);
});

test("parseStatus reports output that is not status JSON", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(Model.parseStatus("node: not found"))), {
    ok: false,
    error: "status output is not JSON",
    demo: false,
    providers: [],
  });
  assert.equal(Model.parseStatus('{"class":"green"}').error, "status output has no providers");
});

test("parseStatus drops unknown classes and bounds count and lengths", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ provider: `p${i}`, class: "green" }));
  const result = Model.parseStatus(
    status([
      { provider: "x".repeat(100), tooltip: "t".repeat(9000), class: "red" },
      { provider: "bad", class: "purple" },
      { provider: 7, class: "green" },
      ...many,
    ]),
  );
  assert.equal(result.providers.length, 8);
  assert.equal(result.providers[0].provider.length, 40);
  assert.equal(result.providers[0].tooltip.length, 4000);
  assert.equal(result.providers.some((p) => p.provider === "bad"), false);
});

test("markup-shaped text passes through as plain characters, with control characters removed", () => {
  const hostile = '<img src="https://example.invalid/tracker">\u0007';
  const [p] = Model.parseStatus(status([{ provider: hostile, tooltip: hostile, class: "green" }])).providers;
  assert.equal(p.tooltip, '<img src="https://example.invalid/tracker">');
  assert.equal(p.text, '<img src="https://example.invalid/tracker">'.slice(0, 40));
});

test("each status maps to a theme colour role", () => {
  assert.deepEqual(
    ["red", "amber", "learning", "green", "idle", "anything"].map(Model.colorRole),
    ["urgent", "warning", "foreground", "foreground", "muted", "muted"],
  );
});

test("a learning provider stays on the bar as a hollow ring, never a filled dot", () => {
  const [p] = Model.parseStatus(status([{ provider: "xai", class: "learning" }])).providers;
  assert.equal(p.status, "learning");
  assert.equal(Model.dot(p.status), "○");
  assert.deepEqual(["green", "amber", "red", "idle"].map(Model.dot), ["●", "●", "●", "●"]);
});
