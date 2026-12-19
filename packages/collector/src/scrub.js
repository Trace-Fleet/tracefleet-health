const MAX_TEXT = 500;
const MAX_ITEMS = 50;
const MAX_DEPTH = 4;

const DENIED_NAMES = new Set([
  "apikey",
  "authorization",
  "bearer",
  "body",
  "content",
  "cookie",
  "headers",
  "installationid",
  "organizationid",
  "system",
  "useraccountid",
  "useraccountuuid",
  "userid",
  "useremail",
]);

const DENIED_SUFFIXES = [
  "apikey",
  "arguments",
  "args",
  "authorization",
  "body",
  "completion",
  "completions",
  "content",
  "cookie",
  "headers",
  "instructions",
  "message",
  "messages",
  "password",
  "prompt",
  "prompts",
  "secret",
  "text",
  "token",
];

const REDACTIONS = [
  [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]"],
  [/\b(?:sk|xai|rk|pk)-[A-Za-z0-9_-]{8,}/g, "[redacted]"],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, "[redacted]"],
  [/\b(api[_-]?key|access[_-]?token|token|secret|password)(["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi, "$1$2[redacted]"],
];

export function isDeniedKey(key) {
  const name = String(key).toLowerCase().replace(/[^a-z0-9]/g, "");
  return DENIED_NAMES.has(name) || DENIED_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

export function scrubText(value) {
  let text = String(value ?? "");
  for (const [pattern, replacement] of REDACTIONS) text = text.replace(pattern, replacement);
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
}

function scrubValue(value, depth) {
  if (typeof value === "string") return scrubText(value);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean" || value === null) return value;
  if (depth >= MAX_DEPTH) return null;
  if (Array.isArray(value)) return value.slice(0, MAX_ITEMS).map((item) => scrubValue(item, depth + 1));
  if (typeof value !== "object") return null;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (!isDeniedKey(key)) out[key] = scrubValue(item, depth + 1);
  }
  return out;
}

export function scrubRecord(record) {
  return scrubValue(record, 0);
}
