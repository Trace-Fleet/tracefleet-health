#!/usr/bin/env node
import { homedir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { report } from "./engine.js";
import { readCalls } from "./store.js";
import { alerting, STATES, WINDOWS, withProviderStatus } from "./view.js";
import { providerStatuses } from "./feeds.js";
import { PROVIDERS } from "./providers.js";
import { activeSource, demoPaths, feedsDir } from "./source.js";
import { runDemo } from "./demo.js";
import { renderCards } from "./cards.js";
import { billingConfigPathFrom, limitsDirFrom, queryUsage, USAGE_RANGES } from "./usage.js";
import {
  DEFAULT_FINISH_AFTER_MS,
  DEFAULT_IDLE_THRESHOLD_MS,
  querySessions,
  SESSION_STATUSES,
} from "./sessions.js";
import { preferredProviderPath, readPreference } from "./preferred-provider.js";
import { currentHealth, runSwitch } from "./switch-command.js";
import { flightDirFrom, storePathFrom } from "@tracefleet-health/collector/config";
import {
  canaryConfigPathFrom,
  describePlan,
  loadCanaryConfig,
  nextDelayMs,
  planCanaryPass,
  runCanaryPass,
} from "./canary.js";
import { listSnapshots } from "./flight.js";
import { fleetMap } from "./fleet.js";
import { renderFleet } from "./fleet-view.js";
import { loadHistory } from "./history.js";
import { createReplay } from "./replay.js";

const USAGE = `usage: tracefleet-health <command>

  watch [--window W] [--interval S]
                              the same provider cards in the terminal, redrawn every S seconds (default 2)
  fleet [--window W] [--watch] [--interval S] [--json]
                              the live fleet map: each provider's state, latency and failures, its running and stuck
                              sessions, and the latest calls; drawn once, or redrawn every S seconds with --watch;
                              --json prints the same model as JSON
  replay [--window W] [--from T] [--to T] [--at T | --cursor N | --incident NAME] [--text]
                              scrub the recorded history (the store and the flight snapshots) to time T, cursor N
                              or incident NAME, and print the fleet map at that point as JSON; --text draws it;
                              T is an ISO time or epoch milliseconds; with no position it shows the end of the range
  status [--window W]         print the health panel as JSON, comparing the last W (15m, 1h or 1d; default 15m)
                              with the 7 days before it
  usage [--range R] [--provider P]
                              print usage aggregation as JSON for range R (24h, 7d, 30d or 90d; default 24h),
                              optionally filtered to provider P; cost presentation follows each provider's billing mode
  sessions [--range R] [--provider P] [--status S] [--id ID] [--include-calls] [--now-ms MS] [--idle-seconds N] [--finish-after-seconds N]
                              print one row per agent session as JSON (newest activity first); status is
                              running, stuck, finished or failed; P and S take one value or a comma-separated
                              list, such as --status running,stuck, and all or no value means every session;
                              --id looks up one session (including anon: ids)
                              and includes its calls for the timeline; --include-calls attaches ordered call
                              steps on every row; --now-ms freezes the window clock (detail lookup should reuse
                              the list snapshot's nowMs); calls without a vendor session id are clustered by
                              provider and time proximity; cost is an API estimate from the pricing table
  switch --to ID [--from ID] [--reason TEXT] [--source S] [--window W]
                              write the preferred provider Tracefleet's chief-of-staff reads; takes a normal target, or an idle
                              one with calls in the last 7 days and under 80% of its quota used, in window W
                              (15m, 1h or 1d; default 15m)
  switch --clear [--reason TEXT] [--source S]
                              delete the preferred-provider file so the chief-of-staff returns to its default
  switch --show               print the stored preference, with stale true after 24 hours, or null
  demo [--phase-seconds N]    replay a slow provider through an in-process collector: normal, slow (amber), failing (red);
                              while it runs, status reads the demo store
  canary run [--dry-run]      send one small fixed prompt to each provider listed in canary.json that has an API key
                              in the environment, record the outcome in the store, and print it as JSON; --dry-run
                              prints the plan and sends nothing; nothing is sent unless canary.json sets enabled true
  canary watch                run canary run every intervalMinutes from canary.json until stopped
  t3-projects [--json]        print T3 Code's active projects, newest first, the T3 provider and model each card starts, and
                              problem: null, noCli, noData, unreadable, noProjects or stopped
  t3-launch --provider ID --project ID|PATH [--prompt TEXT] [--dry-run] [--json]
                              start a brand-new T3 Code thread on provider ID (anthropic, openai, google or xai) with the
                              prompt from stdin or --prompt, and print its thread id and link; it only ever runs
                              t3 thread start, so it cannot message or change an existing thread; --dry-run prints the
                              command and starts nothing
  t3-threads [--json]         print T3 Code's threads, newest first, with each one's worktree and whether it can be handed off;
                              blocked is null, running, resumes, missing, git or shared
  t3-handoff --thread ID --provider ID [--notes TEXT] [--next TEXT] [--dry-run] [--json]
                              commit a stopped thread's unfinished work on its branch, write a handoff note, and start a
                              new thread on provider ID in the same worktree; refuses while any thread runs there, and on
                              main, master, a detached HEAD or a half-done merge or rebase; a TEXT of - reads stdin;
                              --dry-run checks everything, prints the note and changes nothing
  delegate-targets [--json]   print which review CLIs are installed, the review kinds, and the worktrees to review
  delegate --provider ID --kind K (--path PATH | --thread ID) [--base REF] [--prompt TEXT] [--dry-run] [--json]
                              send a branch's diff (at most 48 KiB) to provider ID's own CLI for a read-only review and
                              save the answer; K is diff-review, security-review or second-opinion; a TEXT of - reads
                              stdin; it never writes to the worktree or touches a running thread
  flight                      list the flight recorder snapshots in TRACEFLEET_FLIGHT_DIR, else $XDG_STATE_HOME/tracefleet-health/flight

Reads TRACEFLEET_HEALTH_STORE, else $XDG_STATE_HOME/tracefleet-health/calls.jsonl, else ~/.local/state/tracefleet-health/calls.jsonl.
The preferred-provider file is TRACEFLEET_PREFERRED_PROVIDER_FILE, else $XDG_STATE_HOME/tracefleet/preferred-provider.json, else ~/.local/state/tracefleet/preferred-provider.json. A preference older than 24 hours is stale and ignored.
usage also reads $XDG_STATE_HOME/omarchy/agents/usage/*.json for vendor limits (read-only), with TraceFleet
read-only fallbacks when those records are missing, empty, stale, or waiting for auth.
The t3-* commands and delegate read T3CODE_HOME, else ~/.t3. The t3-* commands run TRACEFLEET_T3_BIN, else t3 on PATH.
Handoff notes and reviews are saved in handoffs and delegations under $XDG_STATE_HOME/tracefleet, else ~/.local/state/tracefleet.
Per-provider billing mode overrides: $XDG_CONFIG_HOME/tracefleet-health/billing.json.`;

async function currentReport(window = "15m") {
  const source = await activeSource(process.env, homedir());
  return { source, healthReport: report(await readCalls(source.storePath), Date.now(), WINDOWS[window].ms) };
}

async function withFeeds(view, nowMs = Date.parse(view.at)) {
  const ids = new Set(alerting(view));
  const feeds = await providerStatuses(PROVIDERS.filter((p) => ids.has(p.id)), {
    dir: feedsDir(process.env, homedir()),
    nowMs,
  });
  return withProviderStatus(view, feeds);
}

async function currentPanel(window) {
  const { source, view } = await currentHealth(process.env, homedir(), window);
  return { source, view: await withFeeds(view) };
}

async function currentFleet(window) {
  const source = await activeSource(process.env, homedir());
  const map = fleetMap(await readCalls(source.storePath), { nowMs: Date.now(), window, demo: source.demo });
  return { source, map: await withFeeds(map) };
}

function windowOption(args) {
  const index = args.indexOf("--window");
  if (index === -1) return "15m";
  const value = args[index + 1];
  if (!Object.hasOwn(WINDOWS, value)) throw new Error(`--window takes ${Object.keys(WINDOWS).join(", ")}.`);
  return value;
}

function rangeOption(args) {
  const index = args.indexOf("--range");
  if (index === -1) return "24h";
  const value = args[index + 1];
  if (!Object.hasOwn(USAGE_RANGES, value)) throw new Error(`--range takes ${Object.keys(USAGE_RANGES).join(", ")}.`);
  return value;
}

function providerOption(args) {
  const index = args.indexOf("--provider");
  if (index === -1) return "all";
  const value = args[index + 1];
  if (typeof value !== "string" || value === "") throw new Error("--provider needs a provider id, or omit it for all.");
  return value;
}

function statusOption(args) {
  const index = args.indexOf("--status");
  if (index === -1) return "all";
  const value = args[index + 1];
  if (typeof value !== "string" || value === "" || value.startsWith("--")) {
    throw new Error(`--status takes all, ${SESSION_STATUSES.join(", ")}, or a comma-separated list of them.`);
  }
  return value;
}

function secondsOption(args, name, fallback, min) {
  const index = args.indexOf(name);
  if (index === -1) return fallback;
  const value = Number(args[index + 1]);
  if (!Number.isFinite(value) || value < min) throw new Error(`${name} needs a number of seconds, ${min} or more.`);
  return value;
}

function idOption(args) {
  const index = args.indexOf("--id");
  if (index === -1) return null;
  const value = args[index + 1];
  if (typeof value !== "string" || value === "" || value.startsWith("--")) {
    throw new Error("--id needs a session id.");
  }
  return value;
}

function flagOption(args, name) {
  return args.includes(name);
}

function nowMsOption(args) {
  const index = args.indexOf("--now-ms");
  if (index === -1) return Date.now();
  const value = Number(args[index + 1]);
  if (!Number.isFinite(value) || value < 0) throw new Error("--now-ms needs a non-negative millisecond timestamp.");
  return value;
}

function colorOutput() {
  return Boolean(process.stdout.isTTY && !process.env.NO_COLOR);
}

async function redraw(intervalMs, frame) {
  process.on("exit", () => process.stdout.write("\x1b[?25h\n"));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(0));
  process.stdout.write("\x1b[?25l");
  for (;;) {
    process.stdout.write(`\x1b[H\x1b[2J${await frame(colorOutput())}\n`);
    await sleep(intervalMs);
  }
}

async function watch(args) {
  const window = windowOption(args);
  const intervalMs = secondsOption(args, "--interval", 2, 0.2) * 1000;
  await redraw(intervalMs, async (color) => {
    const { source, view } = await currentPanel(window);
    return renderCards(view, { color, storePath: source.storePath });
  });
}

async function fleetFrame(window, { color, json }) {
  const { source, map } = await currentFleet(window);
  return json ? JSON.stringify(map) : renderFleet(map, { color, storePath: source.storePath });
}

async function fleet(args) {
  const window = windowOption(args);
  const json = flagOption(args, "--json");
  if (!flagOption(args, "--watch")) {
    console.log(await fleetFrame(window, { color: colorOutput(), json }));
    return;
  }
  if (json) throw new Error("fleet --watch draws text; drop --json or drop --watch.");
  await redraw(secondsOption(args, "--interval", 2, 0.2) * 1000, (color) => fleetFrame(window, { color, json: false }));
}

function timeOption(args, name) {
  const index = args.indexOf(name);
  if (index === -1) return null;
  const value = args[index + 1];
  if (typeof value !== "string" || value === "" || value.startsWith("--")) {
    throw new Error(`${name} needs an ISO time or epoch milliseconds.`);
  }
  const ms = /^-?\d+$/.test(value) ? Number(value) : Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error(`${name} needs an ISO time or epoch milliseconds, got "${value}".`);
  return ms;
}

function cursorOption(args) {
  const index = args.indexOf("--cursor");
  if (index === -1) return null;
  const value = args[index + 1];
  if (!/^\d+$/.test(value ?? "")) throw new Error("--cursor needs a whole number of events, 0 or more.");
  return Number(value);
}

function incidentOf(snapshot) {
  const frozenMs = Date.parse(snapshot.frozenAt);
  const times = snapshot.calls.map((call) => call.atMs);
  return {
    name: snapshot.name,
    reason: snapshot.reason,
    frozenAt: snapshot.frozenAt,
    fromMs: Math.min(frozenMs, ...times),
    toMs: frozenMs,
    calls: snapshot.calls.length,
  };
}

function publicIncident({ fromMs, toMs, ...rest }) {
  return { ...rest, fromAt: isoOrNull(fromMs), toAt: isoOrNull(toMs) };
}

function incidentOption(args, incidents) {
  const index = args.indexOf("--incident");
  if (index === -1) return null;
  const name = args[index + 1];
  const incident = incidents.find((item) => item.name === name);
  if (!incident) throw new Error("--incident needs a snapshot name from tracefleet-health flight.");
  return incident;
}

function positionOption(args, replayer, incident) {
  const at = timeOption(args, "--at");
  const cursor = cursorOption(args);
  if (at !== null && cursor !== null) throw new Error("replay takes one of --at or --cursor.");
  if (at !== null) return { atMs: at, cursor: replayer.cursorAt(at), byTime: true };
  if (cursor !== null) return { atMs: replayer.timeAt(cursor), cursor, byTime: false };
  if (incident) return { atMs: incident.toMs, cursor: replayer.cursorAt(incident.toMs), byTime: false };
  return { atMs: replayer.timeAt(replayer.count), cursor: replayer.count, byTime: false };
}

function isoOrNull(ms) {
  return ms === null || !Number.isFinite(ms) ? null : new Date(ms).toISOString();
}

async function replay(args) {
  const window = windowOption(args);
  const home = homedir();
  const source = await activeSource(process.env, home);
  const history = await loadHistory({
    storePath: source.storePath,
    flightDir: flightDirFrom(process.env, home),
    includeSnapshots: !source.demo,
  });
  const incidents = history.snapshots.map(incidentOf);
  const incident = incidentOption(args, incidents);
  const bounds = incident
    ? { fromMs: incident.fromMs, toMs: incident.toMs }
    : { fromMs: timeOption(args, "--from") ?? -Infinity, toMs: timeOption(args, "--to") ?? Infinity };
  const replayer = createReplay(history.calls, bounds);
  const position = positionOption(args, replayer, incident);
  const options = { window, demo: source.demo };
  const replayed = position.atMs === null ? null : position.byTime ? replayer.fleetAt(position.atMs, options) : replayer.fleetAtCursor(position.cursor, options);
  const atLiveEnd = incident === null && bounds.toMs === Infinity && !position.byTime && position.cursor === replayer.count;
  const fleetAt = replayed === null || !atLiveEnd ? replayed : await withFeeds(replayed, Date.now());
  if (flagOption(args, "--text")) {
    const color = colorOutput();
    const heading = `Replay · cursor ${position.cursor} of ${replayer.count}`;
    console.log(fleetAt === null ? "Replay: no recorded calls yet." : renderFleet(fleetAt, { color, storePath: source.storePath, heading }));
    return;
  }
  console.log(
    JSON.stringify({
      source: { store: source.storePath, demo: source.demo, storeCalls: history.storeCount, snapshots: history.snapshots.length },
      range: {
        from: isoOrNull(bounds.fromMs),
        to: isoOrNull(bounds.toMs),
        count: replayer.count,
        firstAt: isoOrNull(replayer.firstAtMs),
        lastAt: isoOrNull(replayer.lastAtMs),
      },
      cursor: position.cursor,
      at: isoOrNull(position.atMs),
      window,
      incident: incident === null ? null : publicIncident(incident),
      incidents: incidents.map(publicIncident),
      fleet: fleetAt,
    }),
  );
}

async function canary(args) {
  const home = homedir();
  const configPath = canaryConfigPathFrom(process.env, home);
  const config = await loadCanaryConfig(configPath);
  const storePath = storePathFrom(process.env, home);
  const [subcommand] = args;
  if (subcommand === "run") {
    if (args.includes("--dry-run")) {
      const plan = planCanaryPass({ config, env: process.env, calls: await readCalls(storePath), nowMs: Date.now() });
      console.log(JSON.stringify({ config: configPath, enabled: config.enabled, ...describePlan(plan) }));
      return;
    }
    console.log(JSON.stringify(await runCanaryPass({ config, env: process.env, storePath })));
    return;
  }
  if (subcommand === "watch") {
    if (!config.enabled) throw new Error(`canary is disabled; set enabled to true in ${configPath}.`);
    const intervalMs = config.intervalMinutes * 60_000;
    for (;;) {
      const startedMs = Date.now();
      console.log(JSON.stringify(await runCanaryPass({ config, env: process.env, storePath, nowMs: startedMs })));
      await sleep(nextDelayMs(startedMs, Date.now(), intervalMs));
    }
  }
  throw new Error("canary takes run [--dry-run] or watch.");
}

const COMMANDS = {
  watch,
  canary,
  flight: async () => {
    console.log(JSON.stringify(await listSnapshots(flightDirFrom(process.env, homedir()))));
  },
  fleet,
  replay,
  status: async (args) => {
    const { view } = await currentPanel(windowOption(args));
    const preference = await readPreference(preferredProviderPath(process.env, homedir()));
    console.log(JSON.stringify({ ...view, preference }));
  },
  usage: async (args) => {
    const home = homedir();
    const source = await activeSource(process.env, home);
    const snapshot = await queryUsage({
      storePath: source.storePath,
      limitsDir: limitsDirFrom(process.env, home),
      billingConfigPath: billingConfigPathFrom(process.env, home),
      home,
      range: rangeOption(args),
      provider: providerOption(args),
      nowMs: Date.now(),
    });
    console.log(JSON.stringify(snapshot));
  },
  sessions: async (args) => {
    const source = await activeSource(process.env, homedir());
    const id = idOption(args);
    const snapshot = await querySessions({
      storePath: source.storePath,
      range: rangeOption(args),
      provider: providerOption(args),
      status: statusOption(args),
      id,
      includeCalls: flagOption(args, "--include-calls") || id !== null,
      idleThresholdMs: secondsOption(args, "--idle-seconds", DEFAULT_IDLE_THRESHOLD_MS / 1000, 1) * 1000,
      finishAfterMs: secondsOption(args, "--finish-after-seconds", DEFAULT_FINISH_AFTER_MS / 1000, 1) * 1000,
      nowMs: nowMsOption(args),
    });
    console.log(JSON.stringify(snapshot));
  },
  switch: async (args) => {
    await runSwitch(args, { env: process.env, home: homedir() });
  },
  "t3-projects": async (args) => {
    const { runT3Projects } = await import("./t3-launcher.js");
    console.log(JSON.stringify(await runT3Projects(args, { env: process.env, home: homedir() })));
  },
  "t3-launch": async (args) => {
    const { runT3Launch } = await import("./t3-launcher.js");
    console.log(JSON.stringify(await runT3Launch(args, { env: process.env, home: homedir(), stdin: process.stdin })));
  },
  "t3-threads": async (args) => {
    const { runT3Threads } = await import("./t3-threads.js");
    console.log(JSON.stringify(await runT3Threads(args, { env: process.env, home: homedir() })));
  },
  "t3-handoff": async (args) => {
    const { runT3Handoff } = await import("./handoff.js");
    console.log(JSON.stringify(await runT3Handoff(args, { env: process.env, home: homedir(), stdin: process.stdin })));
  },
  "delegate-targets": async (args) => {
    const { runDelegateTargets } = await import("./delegate.js");
    console.log(JSON.stringify(await runDelegateTargets(args, { env: process.env, home: homedir() })));
  },
  delegate: async (args) => {
    const { runDelegate } = await import("./delegate.js");
    console.log(JSON.stringify(await runDelegate(args, { env: process.env, home: homedir(), stdin: process.stdin })));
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
