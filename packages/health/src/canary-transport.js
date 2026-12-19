import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { scrubText } from "@tracefleet-health/collector/scrub";

export const CANARY_PROMPT = "Reply with the single word: ok";

function anthropicRequest({ model, maxTokens, key }) {
  return {
    path: "/v1/messages",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: { model, max_tokens: maxTokens, messages: [{ role: "user", content: CANARY_PROMPT }] },
  };
}

function chatRequest(limitField) {
  return ({ model, maxTokens, key }) => ({
    path: "/v1/chat/completions",
    headers: { authorization: `Bearer ${key}` },
    body: { model, [limitField]: maxTokens, messages: [{ role: "user", content: CANARY_PROMPT }] },
  });
}

function googleRequest({ model, maxTokens, key }) {
  return {
    path: `/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    headers: { "x-goog-api-key": key },
    body: { contents: [{ parts: [{ text: CANARY_PROMPT }] }], generationConfig: { maxOutputTokens: maxTokens } },
  };
}

export const CANARY_TARGETS = {
  anthropic: {
    envKeys: ["ANTHROPIC_API_KEY"],
    baseUrl: "https://api.anthropic.com",
    model: "claude-haiku-4-5",
    build: anthropicRequest,
  },
  xai: {
    envKeys: ["XAI_API_KEY"],
    baseUrl: "https://api.x.ai",
    model: "grok-4.7",
    build: chatRequest("max_tokens"),
  },
  openai: {
    envKeys: ["OPENAI_API_KEY"],
    baseUrl: "https://api.openai.com",
    model: "gpt-6-luna",
    build: chatRequest("max_completion_tokens"),
  },
  google: {
    envKeys: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    baseUrl: "https://generativelanguage.googleapis.com",
    model: "gemini-4-neon",
    build: googleRequest,
  },
};

function errorText(error) {
  return scrubText(error?.code ?? error?.message ?? error);
}

export function postJson({ url, headers, body, timeoutMs }) {
  const started = Date.now();
  const payload = JSON.stringify(body);
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...outcome, durationMs: Date.now() - started });
    };
    const lib = url.protocol === "https:" ? httpsRequest : httpRequest;
    const request = lib(
      url,
      { method: "POST", headers: { ...headers, "content-type": "application/json", "content-length": Buffer.byteLength(payload) } },
      (response) => {
        response.resume();
        response.on("error", (error) => finish({ statusCode: response.statusCode ?? null, error: errorText(error) }));
        response.on("end", () => {
          const ok = response.statusCode >= 200 && response.statusCode < 300;
          finish({ statusCode: response.statusCode, error: ok ? null : `HTTP ${response.statusCode}` });
        });
      },
    );
    timer = setTimeout(() => {
      finish({ statusCode: null, error: "timeout" });
      request.destroy();
    }, timeoutMs);
    request.on("error", (error) => finish({ statusCode: null, error: errorText(error) }));
    request.end(payload);
  });
}
