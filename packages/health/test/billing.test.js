import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BILLING_MODES,
  billingConfigPathFrom,
  detectBillingMode,
  loadBillingOverrides,
  parseBillingOverrides,
  presentTotalCost,
  presentVendorCost,
  resolveBillingMode,
} from "../src/billing.js";

test("detectBillingMode maps tier labels and provider defaults", () => {
  assert.equal(detectBillingMode({ provider: "local" }), "local");
  assert.equal(detectBillingMode({ provider: "anthropic", tierLabel: "Pro" }), "plan");
  assert.equal(detectBillingMode({ provider: "openai", tierLabel: "Plus" }), "plan");
  assert.equal(detectBillingMode({ provider: "xai", tierLabel: "SuperGrok Heavy" }), "plan");
  assert.equal(detectBillingMode({ provider: "openai", planType: "plus" }), "plan");
  assert.equal(detectBillingMode({ provider: "anthropic", tierLabel: "API credits" }), "prepaid");
  assert.equal(detectBillingMode({ provider: "anthropic", tierLabel: "API key" }), "api");
  assert.equal(detectBillingMode({ provider: "anthropic", tierLabel: "" }), "api");
  assert.equal(detectBillingMode({ provider: "google" }), "api");
});

test("resolveBillingMode prefers a valid per-provider override", () => {
  assert.deepEqual(
    resolveBillingMode("anthropic", { tierLabel: "", overrides: { anthropic: "plan" } }),
    { mode: "plan", source: "override" },
  );
  assert.deepEqual(
    resolveBillingMode("anthropic", { tierLabel: "Pro", overrides: { anthropic: "nope" } }),
    { mode: "plan", source: "detected" },
  );
  assert.deepEqual(
    resolveBillingMode("xai", { tierLabel: "SuperGrok Heavy", overrides: {} }),
    { mode: "plan", source: "detected" },
  );
  assert.ok(BILLING_MODES.includes("prepaid"));
});

test("parseBillingOverrides accepts providers map or flat object", () => {
  assert.deepEqual(parseBillingOverrides({ providers: { anthropic: "plan", google: "api" } }), {
    anthropic: "plan",
    google: "api",
  });
  assert.deepEqual(parseBillingOverrides({ openai: "plan", bad: "nope", xai: 1 }), { openai: "plan" });
  assert.deepEqual(parseBillingOverrides(null), {});
  assert.deepEqual(parseBillingOverrides([]), {});
});

test("loadBillingOverrides reads config and ignores missing or invalid files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tfh-billing-"));
  const path = join(dir, "billing.json");
  assert.deepEqual(await loadBillingOverrides(path), {});
  await writeFile(path, "{not json");
  assert.deepEqual(await loadBillingOverrides(path), {});
  await writeFile(path, JSON.stringify({ providers: { anthropic: "plan", openai: "plan", xai: "plan", grokbot: "plan" } }));
  assert.deepEqual(await loadBillingOverrides(path), {
    anthropic: "plan",
    openai: "plan",
    xai: "plan",
    grokbot: "plan",
  });
  assert.equal(billingConfigPathFrom({}, "/home/ryan"), join("/home/ryan", ".config", "tracefleet-health", "billing.json"));
  assert.equal(
    billingConfigPathFrom({ XDG_CONFIG_HOME: "/cfg" }, "/home/ryan"),
    join("/cfg", "tracefleet-health", "billing.json"),
  );
  await mkdir(join(dir, "empty"), { recursive: true });
});

test("presentVendorCost keeps plan primary even when models are unpriced", () => {
  assert.deepEqual(presentVendorCost({ billingMode: "plan", cost: { kind: "priced", usd: 1.25 }, tierLabel: "Pro" }), {
    billingMode: "plan",
    primaryKind: "plan",
    primaryLabel: "Pro",
    usd: null,
    apiEquivalentUsd: 1.25,
    costKind: "priced",
    partial: false,
    unpricedTokens: 0,
    tierLabel: "Pro",
  });
  assert.equal(
    presentVendorCost({ billingMode: "plan", cost: { kind: "unpriced", tokens: 90 }, tierLabel: "Pro" }).primaryKind,
    "plan",
  );
  assert.equal(
    presentVendorCost({ billingMode: "plan", cost: { kind: "partial", usd: 1, unpricedTokens: 40 }, tierLabel: "Pro" }).partial,
    true,
  );
  assert.equal(presentVendorCost({ billingMode: "api", cost: { kind: "priced", usd: 2 } }).primaryLabel, "API spend");
  assert.equal(presentVendorCost({ billingMode: "local", cost: { kind: "priced", usd: 9 } }).primaryLabel, "no cost");
  assert.equal(presentVendorCost({ billingMode: "api", cost: { kind: "unpriced" } }).primaryKind, "unpriced");
});

test("presentTotalCost headlines by shared billing mode without mislabeling mixed spend", () => {
  assert.equal(
    presentTotalCost({
      vendors: [{ billingMode: "plan" }, { billingMode: "plan" }],
      totalCost: { kind: "priced", usd: 3 },
    }).headlineKind,
    "plan",
  );
  assert.equal(
    presentTotalCost({
      vendors: [{ billingMode: "api" }],
      totalCost: { kind: "priced", usd: 3 },
    }).primaryLabel,
    "API spend",
  );
  const mixed = presentTotalCost({
    vendors: [
      { billingMode: "plan", costPresentation: { apiEquivalentUsd: 1.5 } },
      { billingMode: "api", costPresentation: { usd: 2 } },
    ],
    totalCost: { kind: "priced", usd: 3.5 },
  });
  assert.equal(mixed.headlineKind, "mixed");
  assert.equal(mixed.usd, 3.5);
  assert.equal(mixed.apiEquivalentUsd, 1.5);
  const partial = presentTotalCost({
    vendors: [{ billingMode: "api" }],
    totalCost: { kind: "partial", usd: 2, unpricedTokens: 100 },
  });
  assert.equal(partial.partial, true);
  assert.equal(partial.unpricedTokens, 100);
});
