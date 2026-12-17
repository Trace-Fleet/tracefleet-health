import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const BILLING_MODES = Object.freeze(["plan", "api", "prepaid", "local"]);

const PREPAID_RE = /\b(credit|credits|prepaid|pre-paid|top-?up)\b/i;
const API_RE = /\b(api(?:\s*key)?|pay[\s-]?as[\s-]?you[\s-]?go|pay[\s-]?per[\s-]?call|metered)\b/i;

export function billingConfigPathFrom(env, home) {
  const configHome = env.XDG_CONFIG_HOME || join(home, ".config");
  return join(configHome, "tracefleet-health", "billing.json");
}

export function detectBillingMode({ provider, tierLabel = "", planType = "" } = {}) {
  if (provider === "local") return "local";
  const label = String(tierLabel || planType || "").trim();
  if (label === "") return "api";
  if (PREPAID_RE.test(label)) return "prepaid";
  if (API_RE.test(label)) return "api";
  return "plan";
}

export function resolveBillingMode(provider, { tierLabel, planType, overrides = {} } = {}) {
  const override = overrides[provider];
  if (typeof override === "string" && BILLING_MODES.includes(override)) {
    return { mode: override, source: "override" };
  }
  return {
    mode: detectBillingMode({ provider, tierLabel, planType }),
    source: "detected",
  };
}

export function parseBillingOverrides(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  const table = raw.providers && typeof raw.providers === "object" && !Array.isArray(raw.providers) ? raw.providers : raw;
  const out = {};
  for (const [provider, mode] of Object.entries(table)) {
    if (typeof provider !== "string" || provider === "") continue;
    if (typeof mode !== "string" || !BILLING_MODES.includes(mode)) continue;
    out[provider] = mode;
  }
  return out;
}

export async function loadBillingOverrides(configPath) {
  if (typeof configPath !== "string" || configPath === "") return {};
  let text;
  try {
    text = await readFile(configPath, "utf8");
  } catch (error) {
    if (error && error.code === "ENOENT") return {};
    return {};
  }
  try {
    return parseBillingOverrides(JSON.parse(text));
  } catch {
    return {};
  }
}

function moneyFields(cost) {
  const kind = cost?.kind ?? "unpriced";
  const usd = typeof cost?.usd === "number" ? cost.usd : null;
  const unpricedTokens =
    kind === "partial" && typeof cost?.unpricedTokens === "number" ? cost.unpricedTokens : kind === "unpriced" ? (cost?.tokens ?? 0) : 0;
  return { kind, usd, unpricedTokens, partial: kind === "partial" };
}

export function presentVendorCost({ billingMode, cost, tierLabel = "" } = {}) {
  const { kind, usd, unpricedTokens, partial } = moneyFields(cost);
  const tier = String(tierLabel || "").trim();

  if (billingMode === "local") {
    return {
      billingMode: "local",
      primaryKind: "local",
      primaryLabel: "no cost",
      usd: null,
      apiEquivalentUsd: null,
      costKind: kind,
      partial: false,
      unpricedTokens: 0,
      tierLabel: tier,
    };
  }

  if (billingMode === "plan") {
    return {
      billingMode: "plan",
      primaryKind: "plan",
      primaryLabel: tier === "" ? "Plan" : tier,
      usd: null,
      apiEquivalentUsd: kind === "unpriced" ? null : usd,
      costKind: kind,
      partial,
      unpricedTokens,
      tierLabel: tier,
    };
  }

  if (billingMode === "prepaid") {
    return {
      billingMode: "prepaid",
      primaryKind: "prepaid",
      primaryLabel: "Prepaid",
      usd: kind === "unpriced" ? null : usd,
      apiEquivalentUsd: null,
      costKind: kind,
      partial,
      unpricedTokens,
      tierLabel: tier,
    };
  }

  if (kind === "unpriced") {
    return {
      billingMode: billingMode === "api" ? "api" : billingMode || "api",
      primaryKind: "unpriced",
      primaryLabel: "unpriced",
      usd: null,
      apiEquivalentUsd: null,
      costKind: "unpriced",
      partial: false,
      unpricedTokens,
      tierLabel: tier,
    };
  }

  return {
    billingMode: "api",
    primaryKind: "api",
    primaryLabel: "API spend",
    usd,
    apiEquivalentUsd: null,
    costKind: kind,
    partial,
    unpricedTokens,
    tierLabel: tier,
  };
}

export function presentTotalCost({ vendors, totalCost } = {}) {
  const list = Array.isArray(vendors) ? vendors : [];
  const modes = new Set(list.map((row) => row.billingMode).filter(Boolean));
  const { kind, usd, unpricedTokens, partial } = moneyFields(totalCost);

  if (modes.size === 1 && modes.has("local")) {
    return {
      headlineKind: "local",
      primaryLabel: "no cost",
      usd: null,
      apiEquivalentUsd: null,
      costKind: kind,
      partial: false,
      unpricedTokens: 0,
    };
  }
  if (modes.size === 1 && modes.has("plan")) {
    return {
      headlineKind: "plan",
      primaryLabel: "Plan usage",
      usd: null,
      apiEquivalentUsd: kind === "unpriced" ? null : usd,
      costKind: kind,
      partial,
      unpricedTokens,
    };
  }
  if (modes.size === 1 && modes.has("prepaid")) {
    return {
      headlineKind: "prepaid",
      primaryLabel: "Prepaid",
      usd: kind === "unpriced" ? null : usd,
      apiEquivalentUsd: null,
      costKind: kind,
      partial,
      unpricedTokens,
    };
  }
  if (modes.size === 1 && modes.has("api")) {
    return {
      headlineKind: kind === "unpriced" ? "unpriced" : "api",
      primaryLabel: kind === "unpriced" ? "unpriced" : "API spend",
      usd: kind === "unpriced" ? null : usd,
      apiEquivalentUsd: null,
      costKind: kind,
      partial,
      unpricedTokens,
    };
  }
  if (kind === "unpriced") {
    return {
      headlineKind: "unpriced",
      primaryLabel: "unpriced",
      usd: null,
      apiEquivalentUsd: null,
      costKind: "unpriced",
      partial: false,
      unpricedTokens,
    };
  }

  const planApiEquivalent = list
    .filter((row) => row.billingMode === "plan")
    .reduce((sum, row) => {
      const value = row.costPresentation?.apiEquivalentUsd;
      return typeof value === "number" ? sum + value : sum;
    }, 0);
  const hasPlanEquivalent = list.some(
    (row) => row.billingMode === "plan" && typeof row.costPresentation?.apiEquivalentUsd === "number",
  );

  return {
    headlineKind: "mixed",
    primaryLabel: "Usage",
    usd,
    apiEquivalentUsd: hasPlanEquivalent ? planApiEquivalent : null,
    costKind: kind,
    partial,
    unpricedTokens,
  };
}
