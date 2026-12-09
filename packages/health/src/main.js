#!/usr/bin/env node
import { homedir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { report } from "./engine.js";
import { readCalls } from "./store.js";
import { statusJson } from "./status.js";
import { activeSource, demoPaths } from "./source.js";
import { runDemo } from "./demo.js";

const USAGE = `usage: tracefleet-health <command>

  status                      print provider health as JSON: { at, demo, class, providers: [{ provider, text, tooltip, class }] }
  demo [--phase-seconds N]    replay a slow provider through an in-process collector: normal, slow (amber), failing (red);
                              while it runs, status reads the demo store

Reads TRACEFLEET_HEALTH_STORE, else $XDG_STATE_HOME/tracefleet-health/calls.jsonl, else ~/.local/state/tracefleet-health/calls.jsonl.`;

async function currentReport() {
  const source = await activeSource(process.env, homedir());
  return { source, healthReport: report(await readCalls(source.storePath), Date.now()) };
}

function phaseSeconds(args) {
  const index = args.indexOf("--phase-seconds");
  if (index === -1) return 20;
  const value = Number(args[index + 1]);
  if (!Number.isFinite(value) || value < 0) throw new Error("--phase-seconds needs a number of seconds, 0 or more.");
  return value;
}

const COMMANDS = {
  status: async () => {
    const { source, healthReport } = await currentReport();
    console.log(JSON.stringify(statusJson(healthReport, { demo: source.demo })));
  },
  demo: async (args) => {
    const paths = demoPaths(process.env, homedir());
    console.log(`demo store ${paths.store}`);
    await runDemo({
      paths,
      phaseMs: phaseSeconds(args) * 1000,
      sleep,
      onPhase: async (phase) => {
        const { healthReport } = await currentReport();
        const line = healthReport.providers.flatMap((p) => p.models.map((m) => `${m.model} ${m.status}`));
        console.log(`phase ${phase.name}: ${line.join(", ")}`);
      },
    });
    console.log("demo done; status reads the real store again");
  },
};

const [command, ...args] = process.argv.slice(2);
if (!Object.hasOwn(COMMANDS, command)) {
  console.error(USAGE);
  process.exit(2);
}
try {
  await COMMANDS[command](args);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
