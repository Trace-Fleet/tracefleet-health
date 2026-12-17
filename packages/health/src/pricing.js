export const PRICING = {
  sourceUrl: "https://platform.claude.com/docs/en/about-claude/pricing",
  asOf: "2026-12-17",
  sources: [
    "https://platform.claude.com/docs/en/about-claude/pricing",
    "https://developers.openai.com/api/docs/pricing",
    "https://docs.grok.com/developers/pricing",
    "https://ai.google.dev/gemini-api/docs/pricing",
  ],
  models: {
    "claude-opus-5-5": { inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2, cacheWritePerMTok: 5 },
    "claude-sonnet-5-5": { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1, cacheWritePerMTok: 2.5 },
    "claude-haiku-5-5": { inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadPerMTok: 0.01, cacheWritePerMTok: 0.125 },
    "claude-opus-5": { inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, cacheWritePerMTok: 6.25 },
    "claude-sonnet-5": { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.2, cacheWritePerMTok: 2.5 },
    "claude-haiku-4-5": { inputPerMTok: 1, outputPerMTok: 5, cacheReadPerMTok: 0.1, cacheWritePerMTok: 1.25 },
    "claude-sonnet-4-5": { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3, cacheWritePerMTok: 3.75 },
    "claude-opus-4-5": { inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, cacheWritePerMTok: 6.25 },
    "gpt-6.3-astra": { inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.4, cacheWritePerMTok: 10 },
    "gpt-6.2-astra": { inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.4, cacheWritePerMTok: 10 },
    "gpt-6.2-sol": { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1, cacheWritePerMTok: 2.5 },
    "gpt-6.1-sol": { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1, cacheWritePerMTok: 2.5 },
    "gpt-6.1-terra": { inputPerMTok: 1, outputPerMTok: 5, cacheReadPerMTok: 0.05, cacheWritePerMTok: 1.25 },
    "gpt-6-astra": { inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 1, cacheWritePerMTok: 12.5 },
    "gpt-6-sol": { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.2, cacheWritePerMTok: 2.5 },
    "gpt-6-luna": { inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadPerMTok: 0.01, cacheWritePerMTok: 0.125 },
    "grok-4.7": {
      inputPerMTok: 2,
      outputPerMTok: 6,
      cacheReadPerMTok: 0.5,
      longContextFromTokens: 200_000,
      longContext: { inputPerMTok: 4, outputPerMTok: 12, cacheReadPerMTok: 1 },
    },
    "gemini-4-neon": { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.15 },
  },
};

export function modelRates(model, pricing = PRICING) {
  return pricing.models[model] ?? null;
}

function tokenOrZero(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function ratesForCall(call, pricing = PRICING) {
  const base = modelRates(call.model, pricing);
  if (base === null) return null;
  if (
    typeof base.longContextFromTokens === "number" &&
    base.longContext &&
    tokenOrZero(call.inputTokens) >= base.longContextFromTokens
  ) {
    return base.longContext;
  }
  return base;
}

function perMTok(count, rate) {
  if (count <= 0) return 0;
  if (typeof rate !== "number" || !Number.isFinite(rate)) return null;
  return (count / 1_000_000) * rate;
}

export function costUsdForTokens(tokens, rates) {
  if (rates === null) return null;
  const parts = [
    perMTok(tokens.uncachedInput, rates.inputPerMTok),
    perMTok(tokens.cachedInput, rates.cacheReadPerMTok),
    perMTok(tokens.cacheCreation, rates.cacheWritePerMTok),
    perMTok(tokens.output, rates.outputPerMTok),
  ];
  if (parts.some((part) => part === null)) return null;
  return parts.reduce((sum, part) => sum + part, 0);
}

export function cacheSavingsUsd(cachedInput, rates) {
  if (rates === null || cachedInput <= 0) return null;
  if (typeof rates.inputPerMTok !== "number" || typeof rates.cacheReadPerMTok !== "number") return null;
  return ((rates.inputPerMTok - rates.cacheReadPerMTok) * cachedInput) / 1_000_000;
}
