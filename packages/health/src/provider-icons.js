const HEALTH_TO_ICON = {
  anthropic: "claude",
  openai: "codex",
  google: "agy",
  xai: "grok",
};

export function iconIdForProvider(provider) {
  return HEALTH_TO_ICON[provider] ?? provider;
}

export function omarchyUsageId(provider) {
  return iconIdForProvider(provider);
}

export function healthProviderForOmarchyId(omarchyId) {
  for (const [provider, id] of Object.entries(HEALTH_TO_ICON)) {
    if (id === omarchyId) return provider;
  }
  return omarchyId;
}
