#!/usr/bin/env node
import { homedir } from "node:os";
import { storePathFrom } from "@tracefleet-health/collector/config";
import { report } from "./engine.js";
import { readCalls } from "./store.js";
import { statusJson } from "./status.js";

const USAGE = `usage: tracefleet-health status

  status   print provider health as JSON: { at, class, providers: [{ provider, text, tooltip, class }] }

Reads TRACEFLEET_HEALTH_STORE, else $XDG_STATE_HOME/tracefleet-health/calls.jsonl, else ~/.local/state/tracefleet-health/calls.jsonl.`;

async function currentReport() {
  const storePath = storePathFrom(process.env, homedir());
  return report(await readCalls(storePath), Date.now());
}

const COMMANDS = {
  status: async () => {
    console.log(JSON.stringify(statusJson(await currentReport())));
  },
};

const command = process.argv[2];
if (!Object.hasOwn(COMMANDS, command)) {
  console.error(USAGE);
  process.exit(2);
}
await COMMANDS[command]();
