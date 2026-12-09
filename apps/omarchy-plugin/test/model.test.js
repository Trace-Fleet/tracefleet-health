import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../tracefleet.health/Model.js", import.meta.url), "utf8");
const Model = vm.runInNewContext(`${source}\n({ parseStatus, glyph, themeGreen })`);

function plainObject(value) {
  return JSON.parse(JSON.stringify(value));
}

function status(extra = {}) {
  return JSON.stringify({
    at: "2026-12-08T12:00:00Z",
    demo: false,
    window: "15m",
    summary: "1 of 4 providers slower than usual",
    tooltip: "1 of 4 providers slower than usual",
    state: "slower",
    dot: { color: "warning", hollow: false },
    providers: [],
    ...extra,
  });
}

test("parseStatus keeps the bar dot, its tooltip and the demo flag", () => {
  assert.deepEqual(plainObject(Model.parseStatus(status({ demo: true }))), {
    ok: true,
    error: "",
    demo: true,
    dot: { color: "warning", hollow: false },
    tooltip: "1 of 4 providers slower than usual",
  });
});

test("parseStatus reports output that is not status JSON", () => {
  const notJson = Model.parseStatus("node: not found");
  assert.equal(notJson.ok, false);
  assert.equal(notJson.error, "status output is not JSON");
  assert.deepEqual(plainObject(notJson.dot), { color: "urgent", hollow: true });
  assert.equal(Model.parseStatus('{"class":"green","providers":[]}').error, "status output has no dot");
  assert.equal(Model.parseStatus(status({ dot: { color: "purple", hollow: false } })).ok, false);
  assert.equal(Model.parseStatus(status({ dot: { color: "good", hollow: "yes" } })).ok, false);
});

test("the tooltip is bounded, and markup-shaped text stays plain with control characters removed", () => {
  assert.equal(Model.parseStatus(status({ tooltip: "t".repeat(9000) })).tooltip.length, 300);
  const hostile = '<img src="https://example.invalid/tracker">\u0007';
  assert.equal(Model.parseStatus(status({ tooltip: hostile })).tooltip, '<img src="https://example.invalid/tracker">');
  assert.equal(Model.parseStatus(status({ tooltip: 7 })).tooltip, "");
});

test("a hollow dot is a ring and a filled dot is a disc", () => {
  assert.equal(Model.glyph({ color: "foreground", hollow: true }), "○");
  assert.equal(Model.glyph({ color: "good", hollow: false }), "●");
});

test("the normal colour is the theme's green, then color2, else nothing", () => {
  assert.equal(Model.themeGreen('red = "#f7768e"\ngreen = "#9ece6a"\ncolor2 = "#000000"\n'), "#9ece6a");
  assert.equal(Model.themeGreen("color2 = '#a8cd76' # comment\n"), "#a8cd76");
  assert.equal(Model.themeGreen('bright_green = "#b9f27c"\n'), "");
  assert.equal(Model.themeGreen(""), "");
});
