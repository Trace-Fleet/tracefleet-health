import { report } from "./engine.js";
import { readCalls } from "./store.js";
import { panel, STATES, WINDOWS } from "./view.js";
import { PROVIDERS } from "./providers.js";
import { activeSource } from "./source.js";
import { blockedReason, canUseNext } from "./routing.js";
import { reportedLimits } from "./usage.js";
import {
  PROVIDER_IDS,
  clearPreference,
  knownProvider,
  preferenceRecord,
  preferredProviderPath,
  readStoredPreference,
  reasonOption,
  sourceOption,
  writePreference,
  isStale,
} from "./preferred-provider.js";

function option(args, name) {
  const index = args.indexOf(name);
  if (index === -1) return null;
  const value = args[index + 1];
  if (typeof value !== "string" || value === "" || value.startsWith("--")) {
    throw new Error(`${name} needs a value.`);
  }
  return value;
}

function flag(args, name) {
  return args.includes(name);
}

function unknownFlags(args) {
  const allowed = new Set(["--to", "--from", "--reason", "--source", "--window", "--clear", "--show"]);
  const takesValue = new Set(["--to", "--from", "--reason", "--source", "--window"]);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument ${arg}.`);
    if (!allowed.has(arg)) throw new Error(`Unknown option ${arg}.`);
    if (takesValue.has(arg)) i += 1;
  }
}

function providerName(id) {
  return PROVIDERS.find((provider) => provider.id === id)?.name ?? id;
}

function windowOption(args) {
  const value = option(args, "--window");
  if (value === null) return "15m";
  if (!Object.hasOwn(WINDOWS, value)) throw new Error(`--window takes ${Object.keys(WINDOWS).join(", ")}.`);
  return value;
}

export async function currentHealth(env, home, window = "15m") {
  const source = await activeSource(env, home);
  const nowMs = Date.now();
  const healthReport = report(await readCalls(source.storePath), nowMs, WINDOWS[window].ms);
  const limits = source.demo ? [] : await reportedLimits(env, home, nowMs);
  return { source, view: panel(healthReport, { window, demo: source.demo, limits }) };
}

export async function runSwitch(args, { env, home, nowMs = Date.now(), loadPanel } = {}) {
  unknownFlags(args);
  const to = option(args, "--to");
  const from = option(args, "--from");
  const reason = option(args, "--reason");
  const source = option(args, "--source");
  const clear = flag(args, "--clear");
  const show = flag(args, "--show");
  const modes = [to !== null, clear, show].filter(Boolean).length;
  if (modes !== 1) throw new Error("switch takes --to <id>, --clear, or --show.");
  const window = windowOption(args);
  if (show && (from !== null || reason !== null || source !== null || option(args, "--window") !== null)) {
    throw new Error("switch --show takes no other options.");
  }

  const path = preferredProviderPath(env, home);

  if (show) {
    const stored = await readStoredPreference(path);
    if (!stored) {
      console.log("null");
      return;
    }
    console.log(JSON.stringify({ ...stored, stale: isStale(stored, nowMs) }));
    return;
  }

  const who = sourceOption(source, "cli");

  if (clear) {
    const line = await clearPreference(path, {
      source: who,
      reason: reasonOption(reason, "Cleared the preferred provider."),
      nowMs,
    });
    console.log(JSON.stringify(line));
    return;
  }

  if (!knownProvider(to)) throw new Error(`--to takes ${PROVIDER_IDS.join(", ")}.`);
  if (from !== null && !knownProvider(from)) throw new Error(`--from takes ${PROVIDER_IDS.join(", ")}.`);
  if (from !== null && from === to) throw new Error("--from and --to must be different providers.");

  const sourceState = await activeSource(env, home);
  if (sourceState.demo) throw new Error("Cannot switch while demo data is showing.");
  const view = loadPanel ? await loadPanel() : (await currentHealth(env, home, window)).view;
  if (view.demo === true) throw new Error("Cannot switch while demo data is showing.");
  const target = view.providers.find((card) => card.id === to);
  if (!target || !canUseNext(target)) {
    const why = target ? blockedReason(target, STATES[target.state].phrase) : STATES.notReporting.phrase;
    throw new Error(`Cannot switch to ${providerName(to)}: it is ${why}.`);
  }

  const record = preferenceRecord({
    provider: to,
    from,
    source: who,
    reason: reasonOption(reason, "Confirmed preferred provider."),
    nowMs,
  });
  await writePreference(path, record);
  console.log(JSON.stringify(record));
}
