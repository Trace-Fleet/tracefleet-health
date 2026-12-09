import { join } from "node:path";

const DEFAULT_PORT = 4318;

export class InvalidConfig extends Error {}

function portFrom(value) {
  if (value === undefined || value === "") return DEFAULT_PORT;
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new InvalidConfig(`TRACEFLEET_HEALTH_PORT must be a whole number from 1 to 65535, got "${value}".`);
  }
  return port;
}

export function storePathFrom(env, home) {
  const stateHome = env.XDG_STATE_HOME || join(home, ".local", "state");
  return env.TRACEFLEET_HEALTH_STORE || join(stateHome, "tracefleet-health", "calls.jsonl");
}

export function configFrom(env, home) {
  return { port: portFrom(env.TRACEFLEET_HEALTH_PORT), storePath: storePathFrom(env, home) };
}
