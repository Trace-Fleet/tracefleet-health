import { minutes, statsLine } from "./format.js";
import { STATES } from "./view.js";

const COLORS = { normal: "32", learning: "37", slower: "33", failing: "31", idle: "90" };

function paint(text, status, color) {
  return color ? `\x1b[${COLORS[status]}m${text}\x1b[0m` : text;
}

function card(provider, healthReport, color) {
  const state = provider.models.reduce((worst, m) => (STATES[m.state].rank > STATES[worst].rank ? m.state : worst), "idle");
  const lines = [`┌ ${paint("●", state, color)} ${provider.provider}  ${paint(STATES[state].pill.toUpperCase(), state, color)}`];
  for (const model of provider.models) {
    lines.push(`│ ${paint("●", model.state, color)} ${model.model}  ${paint(STATES[model.state].pill, model.state, color)}`);
    lines.push(`│     last ${minutes(healthReport.windowMs).padEnd(4)} ${statsLine(model.current)}`);
    lines.push(`│     baseline ${statsLine(model.baseline)}`);
  }
  lines.push("└");
  return lines.join("\n");
}

export function renderCards(healthReport, { demo = false, color = false, storePath = "" } = {}) {
  const days = Math.round(healthReport.baselineMs / 86_400_000);
  const title = `tracefleet-health  ${healthReport.at.replace("T", " ").slice(0, 19)}Z${demo ? "  DEMO" : ""}`;
  const subtitle = `last ${minutes(healthReport.windowMs)} vs the ${days} days before  ·  ${storePath}`;
  if (healthReport.providers.length === 0) {
    return [title, subtitle, "", "No calls yet. Point Claude Code at the collector to see providers here."].join("\n");
  }
  return [title, subtitle, "", ...healthReport.providers.map((p) => card(p, healthReport, color))].join("\n");
}
