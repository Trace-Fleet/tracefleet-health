#!/usr/bin/env node
import { homedir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { report } from "./engine.js";
import { readCalls } from "./store.js";
import { alerting, panel, STATES, WINDOWS, withProviderStatus } from "./view.js";
import { providerStatuses } from "./feeds.js";
import { PROVIDERS } from "./providers.js";
import { activeSource, demoPaths, feedsDir } from "./source.js";
import { runDemo } from "./demo.js";
import { renderCards } from "./cards.js";

const USAGE = `usage: tracefleet-health <command>

  watch [--window W] [--interval S]
                              the same provider cards in the terminal, redrawn every S seconds (default 2)
  status [--window W]         print the health panel as JSON, comparing the last W (15m, 1h or 1d; default 15m)
                              with the 7 days before it
  demo [--phase-seconds N]    replay a slow provider through an in-process collector: normal, slow (amber), failing (red);
                              while it runs, status reads the demo store

Reads TRACEFLEET_HEALTH_STORE, else $XDG_STATE_HOME/tracefleet-health/calls.jsonl, else ~/.local/state/tracefleet-health/calls.jsonl.`;

async function currentReport(window = "15m") {
  const source = await activeSource(process.env, homedir());
  return { source, healthReport: report(await readCalls(source.storePath), Date.now(), WINDOWS[window].ms) };
}

async function currentPanel(window) {
  const { source, healthReport } = await currentReport(window);
  const view = panel(healthReport, { window, demo: source.demo });
  const ids = new Set(alerting(view));
  const feeds = await providerStatuses(PROVIDERS.filter((p) => ids.has(p.id)), {
    dir: feedsDir(process.env, homedir()),
    nowMs: Date.parse(view.at),
  });
  return { source, view: withProviderStatus(view, feeds) };
}

function windowOption(args) {
  const index = args.indexOf("--window");
  if (index === -1) return "15m";
  const value = args[index + 1];
  if (!Object.hasOwn(WINDOWS, value)) throw new Error(`--window takes ${Object.keys(WINDOWS).join(", ")}.`);
  return value;
}

function secondsOption(args, name, fallback, min) {
  const index = args.indexOf(name);
  if (index === -1) return fallback;
  const value = Number(args[index + 1]);
  if (!Number.isFinite(value) || value < min) throw new Error(`${name} needs a number of seconds, ${min} or more.`);
  return value;
}

async function watch(args) {
  const window = windowOption(args);
  const intervalMs = secondsOption(args, "--interval", 2, 0.2) * 1000;
  const color = process.stdout.isTTY && !process.env.NO_COLOR;
  process.on("exit", () => process.stdout.write("\x1b[?25h\n"));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(0));
  process.stdout.write("\x1b[?25l");
  for (;;) {
    const { source, view } = await currentPanel(window);
    const screen = renderCards(view, { color, storePath: source.storePath });
    process.stdout.write(`\x1b[H\x1b[2J${screen}\n`);
    await sleep(intervalMs);
  }
}

const COMMANDS = {
  watch,
  status: async (args) => {
    const { view } = await currentPanel(windowOption(args));
    console.log(JSON.stringify(view));
  },
  demo: async (args) => {
    const phaseMs = secondsOption(args, "--phase-seconds", 20, 0) * 1000;
    const paths = demoPaths(process.env, homedir());
    console.log(`demo store ${paths.store}`);
    await runDemo({
      paths,
      phaseMs,
      sleep,
      onPhase: async (phase) => {
        const { healthReport } = await currentReport();
        const line = healthReport.providers.flatMap((p) => p.models.map((m) => `${m.model} ${STATES[m.state].pill}`));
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
