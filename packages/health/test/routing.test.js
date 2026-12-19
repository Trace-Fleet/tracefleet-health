import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { report } from "../src/engine.js";
import { fleetMap } from "../src/fleet.js";
import { parseLimitsRecord } from "../src/limits.js";
import { PROVIDERS } from "../src/providers.js";
import { panel, WINDOWS } from "../src/view.js";

const NOW = Date.parse("2026-12-19T12:00:00Z");
const MINUTE = 60_000;
const OMARCHY_ID = { anthropic: "claude", openai: "codex", google: "agy", xai: "grok" };

function calls(provider, count, startMs, overrides = {}) {
  return Array.from({ length: count }, (_, i) => ({
    provider,
    model: `${provider}-model`,
    ok: true,
    atMs: startMs - i * 1000,
    durationMs: 1000,
    ttftMs: 500,
    costUsd: 0.01,
    ...overrides,
  }));
}

const history = (provider) => calls(provider, 30, NOW - 120 * MINUTE);
const normal = (provider) => [...history(provider), ...calls(provider, 5, NOW)];
const slower = (provider) => [...history(provider), ...calls(provider, 5, NOW, { durationMs: 1600 })];
const failing = (provider) => [...history(provider), ...calls(provider, 5, NOW, { ok: false, durationMs: null, ttftMs: null })];
const idle = history;
const learning = (provider) => calls(provider, 4, NOW);

function quota(provider, windows, extra = {}) {
  const limits = Object.entries(windows).map(([label, percent]) => ({ label, percent, resetsAt: "2026-12-20T12:00:00Z" }));
  return parseLimitsRecord({ id: OMARCHY_ID[provider], limits, ...extra }, NOW);
}

function board(list, limits = [], options = {}) {
  const view = panel(report(list.flat(), NOW, WINDOWS["15m"].ms), { window: "15m", limits, ...options });
  return Object.fromEntries(view.providers.map((card) => [card.id, card]));
}

test("every card carries its provider's best-fit role from the registry", () => {
  const cards = board([]);
  assert.deepEqual(Object.fromEntries(PROVIDERS.map(({ id }) => [id, cards[id].role])), {
    anthropic: "UI & architecture",
    xai: "security & review",
    openai: "implementation & tests",
    google: "large-context research",
  });
  assert.equal(board([normal("mistral")]).mistral.role, null);
});

test("the app translates every role in the registry", async () => {
  const src = new URL("../../../apps/fleet-health/src/", import.meta.url);
  const states = await readFile(new URL("ProviderState.js", src), "utf8");
  for (const language of ["en", "da"]) {
    const catalog = JSON.parse(await readFile(new URL(`i18n/${language}.json`, src), "utf8"));
    for (const { role } of PROVIDERS) {
      assert.ok(catalog[role], `${language}.json misses "${role}"`);
      assert.ok(states.includes(`case "${role}":`), `ProviderState.js misses "${role}"`);
    }
  }
});

test("headroom reports the tightest quota window and reads it with the health state", () => {
  const cards = board(
    [normal("anthropic"), idle("xai"), slower("openai"), learning("google")],
    [
      quota("anthropic", { "Session (5-hour)": 0.1, "Weekly (7-day)": 0.36 }),
      quota("xai", { Monthly: 0.25 }, { limitsStale: true }),
      quota("openai", { "5h window": 0.5, "Weekly (7-day)": 0.2 }),
    ],
  );
  assert.deepEqual(cards.anthropic.headroom, { level: "open", quota: { window: "weekly", usedPercent: 36, leftPercent: 64, stale: false } });
  assert.deepEqual(cards.xai.headroom, { level: "underused", quota: { window: "monthly", usedPercent: 25, leftPercent: 75, stale: true } });
  assert.deepEqual(cards.openai.headroom, { level: "degraded", quota: { window: "session", usedPercent: 50, leftPercent: 50, stale: false } });
  assert.deepEqual(cards.google.headroom, { level: "unknown", quota: null });
});

test("a card past 100% of its quota has none left", () => {
  const { anthropic } = board([normal("anthropic")], [quota("anthropic", { Weekly: 1.2 })]);
  assert.deepEqual(anthropic.headroom, { level: "low", quota: { window: "weekly", usedPercent: 100, leftPercent: 0, stale: false } });
});

test("a healthy provider recommends a switch from 80% of its quota, not before", () => {
  const at = (percent) => board([normal("anthropic"), normal("xai")], [quota("anthropic", { Weekly: percent }), quota("xai", { Weekly: 0.1 })]);
  assert.equal(at(0.79).anthropic.recommend, null);
  assert.equal(at(0.79).anthropic.headroom.level, "open");
  const { anthropic, xai } = at(0.8);
  assert.equal(anthropic.headroom.level, "low");
  assert.equal(anthropic.recommend.id, "xai");
  assert.equal(anthropic.recommend.name, "Grok");
  assert.equal(anthropic.recommend.reason, "Claude has 20% of its weekly quota left; Grok is normal with 90% of its weekly quota left.");
  assert.equal(xai.recommend, null);
});

test("slower and failing providers recommend an idle provider with headroom when none is normal", () => {
  for (const [degraded, phrase] of [[slower, "slower than usual"], [failing, "failing"]]) {
    const { openai } = board([degraded("openai"), idle("xai")], [quota("xai", { Weekly: 0.36 })]);
    assert.equal(openai.recommend.id, "xai");
    assert.equal(openai.recommend.headroom.level, "underused");
    assert.equal(openai.recommend.reason, `Codex is ${phrase}; Grok is idle with 64% of its weekly quota left.`);
    assert.deepEqual(openai.switchTo, []);
  }
});

test("the recommendation prefers normal over idle, then the most quota left, then a known quota", () => {
  const list = [failing("openai"), normal("anthropic"), normal("xai"), idle("google")];
  const pick = (limits) => board(list, limits).openai.recommend.id;
  assert.equal(pick([quota("anthropic", { Weekly: 0.5 }), quota("xai", { Weekly: 0.2 }), quota("google", { Weekly: 0 })]), "xai");
  assert.equal(pick([quota("xai", { Weekly: 0.7 })]), "xai");
  assert.equal(pick([quota("anthropic", { Weekly: 0.9 }), quota("xai", { Weekly: 0.85 }), quota("google", { Weekly: 0 })]), "google");
  const { openai } = board(list, [quota("anthropic", { Weekly: 0.5 }), quota("xai", { Weekly: 0.2 })]);
  assert.deepEqual(openai.switchTo.map(({ id }) => id), ["xai", "anthropic"]);
});

test("nothing is recommended when every other provider is degraded, silent, learning or out of quota", () => {
  const { openai } = board([failing("openai"), slower("anthropic"), learning("xai"), idle("google")], [quota("google", { Weekly: 0.95 })]);
  assert.equal(openai.recommend, null);
});

test("Use next takes normal and idle providers with headroom, and nothing else", () => {
  const cards = board([normal("anthropic"), idle("xai"), slower("openai"), learning("google"), normal("mistral")]);
  assert.deepEqual(
    Object.fromEntries(Object.values(cards).map((card) => [card.id, card.useNext])),
    { anthropic: true, xai: true, openai: false, google: false, mistral: false },
  );
  assert.equal(board([failing("openai")]).openai.useNext, false);
  assert.equal(board([]).openai.useNext, false);
  assert.equal(board([idle("xai")], [quota("xai", { Weekly: 0.8 })]).xai.useNext, false);
  assert.equal(board([normal("xai")], [quota("xai", { Weekly: 0.95 })]).xai.useNext, true);
});

test("demo data offers no target", () => {
  const cards = board([failing("openai"), normal("xai")], [], { demo: true });
  assert.equal(cards.xai.useNext, false);
  assert.equal(cards.openai.recommend, null);
});

test("the fleet map, which reads no quota, makes no quota claim", () => {
  const [first] = fleetMap(normal("anthropic"), { nowMs: NOW }).providers;
  for (const key of ["headroom", "useNext", "recommend"]) assert.equal(key in first, false);
});
