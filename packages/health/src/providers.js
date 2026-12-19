export const PROVIDERS = [
  { id: "anthropic", name: "Claude", maker: "Anthropic", role: "UI & architecture", feed: { url: "https://status.claude.com/api/v2/summary.json", format: "statuspage" } },
  { id: "xai", name: "Grok", maker: "xAI", role: "security & review", feed: { url: "https://data.x.ai/status/summary.json", format: "statuspage" } },
  { id: "openai", name: "Codex", maker: "OpenAI", role: "implementation & tests", feed: { url: "https://status.openai.com/api/v2/incidents.json", format: "statuspage" } },
  { id: "google", name: "Gemini", maker: "Google", role: "large-context research", feed: { url: "https://status.cloud.google.com/incidents.json", format: "googleCloud" } },
];
