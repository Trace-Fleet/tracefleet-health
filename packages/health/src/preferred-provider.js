import { chmod, mkdir, open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PROVIDERS } from "./providers.js";

export const PREFERENCE_VERSION = 1;
export const PREFERENCE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const PROVIDER_IDS = PROVIDERS.map((provider) => provider.id);

const FILE_MODE = 0o600;
const DIR_MODE = 0o700;
const SOURCE_MAX = 40;
const REASON_MAX = 300;
const KNOWN = new Set(PROVIDER_IDS);

export function preferredProviderPath(env, home) {
  const override = env.TRACEFLEET_PREFERRED_PROVIDER_FILE;
  if (typeof override === "string" && override !== "") return override;
  const stateHome = env.XDG_STATE_HOME || join(home, ".local", "state");
  return join(stateHome, "tracefleet", "preferred-provider.json");
}

export function historyPath(preferencePath) {
  return join(dirname(preferencePath), "provider-switches.jsonl");
}

export function knownProvider(id) {
  return typeof id === "string" && KNOWN.has(id);
}

function plainText(value, max) {
  return typeof value === "string" && value !== "" && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
}

export function parsePreference(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (raw.version !== PREFERENCE_VERSION) return null;
  if (!knownProvider(raw.provider)) return null;
  if (raw.from !== null && !knownProvider(raw.from)) return null;
  if (typeof raw.setAt !== "string" || Number.isNaN(Date.parse(raw.setAt))) return null;
  if (!plainText(raw.source, SOURCE_MAX) || !plainText(raw.reason, REASON_MAX)) return null;
  return {
    version: PREFERENCE_VERSION,
    provider: raw.provider,
    from: raw.from,
    setAt: raw.setAt,
    source: raw.source,
    reason: raw.reason,
  };
}

export function isStale(preference, nowMs) {
  return nowMs - Date.parse(preference.setAt) > PREFERENCE_MAX_AGE_MS;
}

export async function readStoredPreference(path) {
  try {
    return parsePreference(JSON.parse(await readFile(path, "utf8")));
  } catch {
    return null;
  }
}

export async function readPreference(path, nowMs = Date.now()) {
  const parsed = await readStoredPreference(path);
  if (!parsed || isStale(parsed, nowMs)) return null;
  return parsed;
}

async function ensureOwnerDir(path) {
  const dir = dirname(path);
  if (dir === "." || dir === "/") return;
  await mkdir(dir, { recursive: true, mode: DIR_MODE });
  await chmod(dir, DIR_MODE);
}

async function appendHistory(preferencePath, line) {
  await ensureOwnerDir(preferencePath);
  const history = historyPath(preferencePath);
  const handle = await open(history, "a", FILE_MODE);
  try {
    await handle.chmod(FILE_MODE);
    await handle.appendFile(`${JSON.stringify(line)}\n`);
  } finally {
    await handle.close();
  }
}

export function preferenceRecord({ provider, from, source, reason, nowMs = Date.now() }) {
  return {
    version: PREFERENCE_VERSION,
    provider,
    from,
    setAt: new Date(nowMs).toISOString(),
    source,
    reason,
  };
}

export async function writePreference(path, record) {
  await ensureOwnerDir(path);
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(record)}\n`, { mode: FILE_MODE });
    await chmod(temp, FILE_MODE);
    await rename(temp, path);
    await chmod(path, FILE_MODE);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
  await appendHistory(path, { ...record, action: "switch" });
  return record;
}

export async function clearPreference(path, { source, reason, nowMs = Date.now() } = {}) {
  const previous = await readStoredPreference(path);
  await ensureOwnerDir(path);
  try {
    await unlink(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const line = {
    version: PREFERENCE_VERSION,
    provider: previous?.provider ?? null,
    from: previous?.from ?? null,
    setAt: new Date(nowMs).toISOString(),
    source,
    reason,
    action: "clear",
  };
  await appendHistory(path, line);
  return line;
}

export function sourceOption(value, fallback) {
  const source = value ?? fallback;
  if (!plainText(source, SOURCE_MAX)) throw new Error(`--source needs 1 to ${SOURCE_MAX} plain characters.`);
  return source;
}

export function reasonOption(value, fallback) {
  const reason = value ?? fallback;
  if (!plainText(reason, REASON_MAX)) throw new Error(`--reason needs 1 to ${REASON_MAX} plain characters.`);
  return reason;
}
