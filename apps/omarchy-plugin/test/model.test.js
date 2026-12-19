import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../tracefleet.health/Model.js", import.meta.url), "utf8");
const Model = vm.runInNewContext(
  `${source}\n({ parseStatus, unavailable, glyph, themeGreen, sparkGeometry, switchTarget, switchConfirmVisible, switchErrorAfterExit, contrast, blend, hexOf, cardSurface, pillSurface, ink, inkRoles, highlightRoles, highlightInk, CARD_TINT, PILL_TINT })`,
);
const THEMES = JSON.parse(readFileSync(new URL("./fixtures/omarchy-themes.json", import.meta.url), "utf8"));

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
  severity: "warning",
  open: true,
  sentence: "Slow replies take 2.1 s, normally 0.8 s. No failures.",
  spark: { points: [800, null, 2100, 1900, null, null, null, null, null, null, null, 2000], band: { lowMs: 600, highMs: 1100, label: "Normal range" } },
  learning: null,
  details: [{ label: "Typical reply", severity: "warning", value: "2.1 s", help: "Half of replies finish faster than this." }],
  status: "OpenAI status: degraded since 8:05. It's them, not you.",
  statusSeverity: "warning",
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
  severity: null,
  open: false,
  spark: null,
  learning: { seen: 3, needed: 20, text: "Seen 3 of 20 successful calls" },
  details: [{ label: "Typical reply", severity: null, value: "2.1 s", help: "Half of replies finish faster than this." }],
  status: null,
  statusSeverity: null,
  hint: null,
  switchTo: [],
};

function paletteOf(theme) {
  return {
    popup: theme.background,
    text: theme.foreground,
    accent: theme.accent,
    urgent: theme.red,
    warning: theme.yellow,
    good: theme.green,
    muted: theme.muted,
  };
}

const ROLE_HEX = (palette) => ({ good: palette.good, warning: palette.warning, urgent: palette.urgent, muted: palette.muted, foreground: palette.text });

const MATTE_BLACK = THEMES.find((theme) => theme.name === "matte-black");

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

test("parseStatus keeps the urgent and warning severities on the panel, each card, each detail row and each status note", () => {
  const result = plainObject(Model.parseStatus(status({ severity: "urgent", providers: [codex, grok] })));
  assert.equal(result.severity, "urgent");
  assert.equal(result.providers[0].severity, "warning");
  assert.equal(result.providers[0].statusSeverity, "warning");
  assert.equal(result.providers[0].details[0].severity, "warning");
  assert.equal(result.providers[1].severity, null);
});

test("parseStatus drops any severity that is not urgent or warning", () => {
  const hostile = { ...codex, severity: "critical", statusSeverity: "<img src=x>", details: [{ label: "Failed calls", severity: "purple", value: "1 of 2", help: "" }] };
  const result = Model.parseStatus(status({ severity: "fatal", providers: [hostile] }));
  assert.equal(result.severity, null);
  assert.equal(result.providers[0].severity, null);
  assert.equal(result.providers[0].statusSeverity, null);
  assert.equal(result.providers[0].details[0].severity, null);
  assert.equal(Model.parseStatus("node: not found").severity, null);
});

test("highlight roles put the semantic color first, then the accent, then the text, and other roles fall back to the text", () => {
  assert.deepEqual(plainObject(Model.highlightRoles("urgent")), ["urgent", "accent", "text"]);
  assert.deepEqual(plainObject(Model.highlightRoles("warning")), ["warning", "accent", "text"]);
  assert.equal(Model.highlightRoles(null), null);
  assert.equal(Model.highlightRoles("normal"), null);
  assert.deepEqual(plainObject(Model.inkRoles("good")), ["good", "text"]);
  assert.deepEqual(plainObject(Model.inkRoles("foreground")), ["text"]);
  assert.deepEqual(plainObject(Model.inkRoles("not-a-role")), ["text"]);
});

test("a highlight with no severity is the plain text color, and each severity picks its own color when it reads", () => {
  const palette = paletteOf(THEMES.find((theme) => theme.name === "catppuccin"));
  const surface = Model.cardSurface(palette);
  assert.equal(Model.highlightInk(palette, null, surface), palette.text);
  assert.equal(Model.highlightInk(palette, "urgent", surface), palette.urgent);
  assert.equal(Model.highlightInk(palette, "warning", surface), palette.warning);
});

test("WCAG contrast is the standard ratio, and an invalid color reads as no contrast", () => {
  assert.equal(Math.round(Model.contrast("#000000", "#ffffff")), 21);
  assert.equal(Model.contrast("#777777", "#777777"), 1);
  assert.equal(Model.contrast("#ffffff", "#000000"), Model.contrast("#000000", "#ffffff"));
  assert.equal(Model.contrast("not a colour", "#ffffff"), 0);
});

test("blend mixes the channels by alpha, and a Qt color converts to a hex string", () => {
  assert.equal(Model.blend("#ffffff", 0.5, "#000000"), "#808080");
  assert.equal(Model.blend("#ff0000", 0, "#123456"), "#123456");
  assert.equal(Model.blend("#ff0000", 1, "#123456"), "#ff0000");
  assert.equal(Model.blend("nope", 0.5, "#123456"), "");
  assert.equal(Model.hexOf({ r: 1, g: 0, b: 0.5 }), "#ff0080");
  assert.equal(Model.hexOf(null), "");
});

test("the card and pill tints are the same values the QML paints", () => {
  assert.equal(Model.CARD_TINT, 0.045);
  assert.equal(Model.PILL_TINT, 0.16);
  const palette = paletteOf(MATTE_BLACK);
  assert.equal(Model.cardSurface(palette), Model.blend(palette.text, 0.045, palette.popup));
  assert.equal(Model.pillSurface(palette.urgent, Model.cardSurface(palette)), Model.blend(palette.urgent, 0.16, Model.cardSurface(palette)));
});

test("every highlighted text color clears 4.5:1 on its card, on Matte Black and every official Omarchy theme, dark and light", () => {
  const failures = [];
  for (const theme of THEMES) {
    const palette = paletteOf(theme);
    const card = Model.cardSurface(palette);
    for (const severity of ["urgent", "warning", null]) {
      const color = Model.highlightInk(palette, severity, card);
      if (Model.contrast(color, card) < 4.5) failures.push(`${theme.name} ${severity ?? "plain"} ${color} on ${card}`);
    }
  }
  assert.deepEqual(failures, []);
});

test("every failure pill text color clears 4.5:1 on its tinted pill, for every dot color, on every official Omarchy theme", () => {
  const failures = [];
  for (const theme of THEMES) {
    const palette = paletteOf(theme);
    const card = Model.cardSurface(palette);
    for (const [role, roleHex] of Object.entries(ROLE_HEX(palette))) {
      const pill = Model.pillSurface(roleHex, card);
      const color = Model.ink(palette, Model.inkRoles(role), pill);
      if (Model.contrast(color, pill) < 4.5) failures.push(`${theme.name} ${role} ${color} on ${pill}`);
    }
  }
  assert.deepEqual(failures, []);
});

test("the Omarchy themes cover both light and dark palettes", () => {
  assert.ok(THEMES.some((theme) => theme.mode === "light"));
  assert.ok(THEMES.some((theme) => theme.mode === "dark"));
  assert.ok(THEMES.length >= 20);
});

test("Matte Black: the yellow warning misses 4.5:1 on its card, so warnings take the accent, and its red still reads", () => {
  const palette = paletteOf(MATTE_BLACK);
  const card = Model.cardSurface(palette);
  assert.ok(Model.contrast(palette.warning, card) < 4.5);
  assert.equal(Model.highlightInk(palette, "warning", card), palette.accent);
  assert.equal(Model.highlightInk(palette, "urgent", card), palette.urgent);
  assert.ok(Model.contrast(palette.urgent, card) >= 4.5);
});

test("a red that reads on the card but not on its own tinted pill is not used for the pill text", () => {
  const palette = paletteOf(MATTE_BLACK);
  const pill = Model.pillSurface(palette.urgent, Model.cardSurface(palette));
  assert.ok(Model.contrast(palette.urgent, pill) < 4.5);
  assert.notEqual(Model.ink(palette, Model.inkRoles("urgent"), pill), palette.urgent);
  assert.ok(Model.contrast(Model.ink(palette, Model.inkRoles("urgent"), pill), pill) >= 4.5);
});

test("Miasma: a red that misses on its card falls back to the accent or the text, never to the miss", () => {
  const miasma = paletteOf(THEMES.find((theme) => theme.name === "miasma"));
  const card = Model.cardSurface(miasma);
  assert.ok(Model.contrast(miasma.urgent, card) < 4.5);
  assert.notEqual(Model.highlightInk(miasma, "urgent", card), miasma.urgent);
  assert.ok(Model.contrast(Model.highlightInk(miasma, "urgent", card), card) >= 4.5);
});

test("the bar and cards paint their highlights through the model, so the contrast check covers what is drawn", () => {
  const card = readFileSync(new URL("../tracefleet.health/ProviderCard.qml", import.meta.url), "utf8");
  assert.match(card, /Model\.highlightInk\(root\.palette, root\.card\.severity, root\.cardHex\)/);
  assert.match(card, /Model\.highlightInk\(root\.palette, modelData\.severity, root\.cardHex\)/);
  assert.match(card, /Model\.highlightInk\(root\.palette, root\.card\.statusSeverity, root\.cardHex\)/);
  assert.match(card, /root\.pillInk/);
  const panel = readFileSync(new URL("../tracefleet.health/HealthPanel.qml", import.meta.url), "utf8");
  assert.match(panel, /Model\.highlightInk\(root\.palette, root\.view\.severity, root\.palette\.popup\)/);
  const bar = readFileSync(new URL("../tracefleet.health/BarWidget.qml", import.meta.url), "utf8");
  assert.match(bar, /Model\.hexOf\(Commons\.Color\.urgent\)/);
  assert.match(bar, /Model\.cardSurface\(root\.inkPalette\)/);
});

const idle = {
  ...grok,
  id: "openai",
  name: "Codex",
  maker: "OpenAI",
  model: "gpt-5.5-codex",
  moreModels: null,
  state: "idle",
  pill: "Idle",
  dot: { color: "muted", hollow: false },
  severity: null,
  open: false,
  spark: null,
  learning: null,
  sentence: "No calls in the last 15 minutes.",
  details: [],
  hint: null,
  switchTo: [],
};

const notReporting = {
  ...idle,
  id: "google",
  name: "Gemini",
  model: "",
  state: "notReporting",
  pill: "Not reporting",
  sentence: "No calls in the last 7 days.",
};

test("Idle and Not reporting cards keep their own pill text and the muted dot", () => {
  const result = plainObject(Model.parseStatus(status({ providers: [idle, notReporting] })));
  assert.deepEqual(result.providers.map((p) => [p.state, p.pill, p.dot]), [
    ["idle", "Idle", { color: "muted", hollow: false }],
    ["notReporting", "Not reporting", { color: "muted", hollow: false }],
  ]);
  assert.equal(result.providers[1].sentence, "No calls in the last 7 days.");
});

test("the Idle and Not reporting pills clear 4.5:1 on their tinted pill on Matte Black and every official Omarchy theme", () => {
  const failures = [];
  for (const theme of THEMES) {
    const palette = paletteOf(theme);
    const card = Model.cardSurface(palette);
    const pill = Model.pillSurface(palette.muted, card);
    const ink = Model.ink(palette, Model.inkRoles("muted"), pill);
    if (Model.contrast(ink, pill) < 4.5) failures.push(`${theme.name} ${ink} on ${pill}`);
  }
  assert.deepEqual(failures, []);
  assert.equal(THEMES.some((theme) => theme.name === "matte-black"), true);
});
