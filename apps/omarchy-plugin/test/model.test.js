import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../tracefleet.health/Model.js", import.meta.url), "utf8");
const Model = vm.runInNewContext(`${source}\n({ parseStatus, unavailable, glyph, themeGreen, sparkGeometry, switchTarget, switchConfirmVisible, switchErrorAfterExit })`);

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

const codex = {
  id: "openai",
  name: "Codex",
  maker: "OpenAI",
  model: "gpt-5.5-codex",
  moreModels: "+1 model",
  state: "slower",
  pill: "Slower than usual",
  dot: { color: "warning", hollow: false },
  open: true,
  sentence: "Slow replies take 2.1 s, normally 0.8 s. No failures.",
  spark: { points: [800, null, 2100, 1900, null, null, null, null, null, null, null, 2000], band: { lowMs: 600, highMs: 1100, label: "Normal range" } },
  learning: null,
  details: [{ label: "Typical reply", value: "2.1 s", help: "Half of replies finish faster than this." }],
  status: "OpenAI status: degraded since 8:05. It's them, not you.",
  hint: "Claude is working normally.",
  switchTo: [{ id: "anthropic", name: "Claude" }],
};

const grok = {
  ...codex,
  id: "xai",
  name: "Grok",
  maker: "xAI",
  model: "grok-5",
  moreModels: null,
  pill: "Still learning",
  dot: { color: "foreground", hollow: true },
  open: false,
  spark: null,
  learning: { seen: 3, needed: 20, text: "Seen 3 of 20 successful calls" },
  status: null,
  hint: null,
  switchTo: [],
};

test("parseStatus keeps the bar dot, the popup header and every card as sent", () => {
  const result = plainObject(Model.parseStatus(status({ demo: true, title: "AI providers", windows: ["15m", "1h", "1d"], providers: [codex, grok] })));
  assert.equal(result.ok, true);
  assert.equal(result.demo, true);
  assert.deepEqual(result.dot, { color: "warning", hollow: false });
  assert.equal(result.tooltip, "1 of 4 providers slower than usual");
  assert.equal(result.title, "AI providers");
  assert.equal(result.summary, "1 of 4 providers slower than usual");
  assert.equal(result.window, "15m");
  assert.deepEqual(result.windows, ["15m", "1h", "1d"]);
  assert.deepEqual(result.providers[0], { ...codex, moreModels: "+1 model" });
  assert.deepEqual(result.providers[1].learning, { seen: 3, needed: 20, text: "Seen 3 of 20 successful calls" });
  assert.equal(result.providers[1].spark, null);
  assert.equal(result.providers[1].status, "");
  assert.equal(result.preference, null);
});

test("parseStatus keeps a version 1 preference and the first healthy switch target", () => {
  const preference = {
    version: 1,
    provider: "xai",
    from: "openai",
    setAt: "2026-12-17T20:10:00.000Z",
    source: "health-panel",
    reason: "Codex is failing; Grok is working normally.",
  };
  const result = plainObject(Model.parseStatus(status({ preference, providers: [codex] })));
  assert.deepEqual(result.preference, preference);
  assert.deepEqual(plainObject(Model.switchTarget(result.providers[0])), { id: "anthropic", name: "Claude" });
  assert.equal(Model.parseStatus(status({ preference: { ...preference, version: 2 } })).preference, null);
  assert.equal(Model.switchTarget({ switchTo: [] }), null);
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

test("cards are bounded: count, text, sparkline points, details, and cards with a bad dot are dropped", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ ...grok, id: `p${i}` }));
  const result = Model.parseStatus(
    status({
      providers: [
        { ...codex, sentence: "s".repeat(5000), spark: { points: [1, "2", -3, Infinity, ...Array(20).fill(5)], band: { lowMs: "x", highMs: 2 } }, details: Array(9).fill(codex.details[0]) },
        { ...codex, dot: { color: "purple", hollow: false } },
        "not a card",
        ...many,
      ],
    }),
  );
  assert.equal(result.providers.length, 8);
  const [first] = result.providers;
  assert.equal(first.sentence.length, 300);
  assert.deepEqual(plainObject(first.spark), { points: [1, null, null, null, 5, 5, 5, 5, 5, 5, 5, 5], band: null });
  assert.equal(first.details.length, 5);
  assert.equal(result.providers.some((p) => p.dot.color === "purple"), false);
});

test("card text that looks like markup stays plain", () => {
  const hostile = '<img src="https://example.invalid/tracker">\u0007';
  const [card] = Model.parseStatus(status({ providers: [{ ...codex, name: hostile, sentence: hostile, hint: hostile }] })).providers;
  assert.equal(card.sentence, '<img src="https://example.invalid/tracker">');
  assert.equal(card.hint, '<img src="https://example.invalid/tracker">');
  assert.equal(card.name, '<img src="https://example.invalid/tracker">'.slice(0, 40));
});

test("a learning progress without sane counts is dropped", () => {
  const [card] = Model.parseStatus(status({ providers: [{ ...grok, learning: { seen: -1, needed: 20, text: "x" } }] })).providers;
  assert.equal(card.learning, null);
});

test("sparkline geometry scales reply times and the normal range into the box, and breaks lines at gaps", () => {
  const spark = { points: [1000, 2000, null, 3000, null, null, null, null, null, null, null, 1000], band: { lowMs: 1000, highMs: 2000, label: "" } };
  const geometry = plainObject(Model.sparkGeometry(spark, 110, 50, 5));
  assert.deepEqual(geometry.band, { top: 25, bottom: 45 });
  assert.deepEqual(geometry.lines, [
    [
      { x: 5, y: 45 },
      { x: 14.090909090909092, y: 25 },
    ],
    [{ x: 32.27272727272727, y: 5 }],
    [{ x: 105, y: 45 }],
  ]);
  assert.equal(Model.sparkGeometry({ points: Array(12).fill(null), band: null }, 110, 50, 5), null);
  const flat = plainObject(Model.sparkGeometry({ points: [800, 800, ...Array(10).fill(null)], band: null }, 110, 50, 5));
  assert.deepEqual(flat.lines[0].map((p) => p.y), [25, 25]);
});

test("the panel switch command judges the selected window", () => {
  const bar = readFileSync(new URL("../tracefleet.health/BarWidget.qml", import.meta.url), "utf8");
  assert.match(bar, /"switch", "--to".*"--window", root\.window/);
});

test("confirmation stays visible when the switch target disappears", () => {
  assert.equal(Model.switchConfirmVisible(true), true);
  assert.equal(Model.switchConfirmVisible(false), false);
  assert.equal(Model.switchTarget({ switchTo: [] }), null);
  const card = readFileSync(new URL("../tracefleet.health/ProviderCard.qml", import.meta.url), "utf8");
  assert.match(card, /visible: Model\.switchConfirmVisible\(root\.confirming\)/);
});

test("a successful queued Switch or Clear clears an earlier switch failure", () => {
  assert.equal(Model.switchErrorAfterExit(1, "Cannot switch to Grok: it is failing.\n", "tracefleet-health exited 1"), "Cannot switch to Grok: it is failing.");
  assert.equal(Model.switchErrorAfterExit(0, "Cannot switch to Grok: it is failing.\n", "tracefleet-health exited 1"), "");
  const bar = readFileSync(new URL("../tracefleet.health/BarWidget.qml", import.meta.url), "utf8");
  assert.match(bar, /switchErrorAfterExit/);
});

test("a later Switch or Clear waits for the in-flight switch process", () => {
  const bar = readFileSync(new URL("../tracefleet.health/BarWidget.qml", import.meta.url), "utf8");
  assert.match(bar, /switchQueue/);
  assert.match(bar, /root\.switchQueue = root\.switchQueue\.concat\(\[command\]\)/);
  assert.match(bar, /root\.startSwitch\(next\)/);
});
