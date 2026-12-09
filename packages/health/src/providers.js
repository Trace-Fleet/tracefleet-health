export const PROVIDERS = [
  { id: "anthropic", name: "Claude", maker: "Anthropic", feed: { url: "https://status.claude.com/api/v2/summary.json", format: "statuspage" } },
  { id: "xai", name: "Grok", maker: "xAI", feed: { url: "https://data.x.ai/status/summary.json", format: "statuspage" } },
  { id: "openai", name: "Codex", maker: "OpenAI", feed: { url: "https://status.openai.com/api/v2/incidents.json", format: "statuspage" } },
  { id: "google", name: "Gemini", maker: "Google", feed: { url: "https://status.cloud.google.com/incidents.json", format: "googleCloud" } },
];
