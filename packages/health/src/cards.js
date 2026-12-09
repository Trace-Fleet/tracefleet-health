import { minutes, statsLine } from "./format.js";

const COLORS = { green: "32", learning: "37", amber: "33", red: "31", idle: "90" };

function paint(text, status, color) {
  return color ? `\x1b[${COLORS[status]}m${text}\x1b[0m` : text;
}

function card(provider, healthReport, color) {
  const lines = [`┌ ${paint("●", provider.status, color)} ${provider.provider}  ${paint(provider.status.toUpperCase(), provider.status, color)}`];
  for (const model of provider.models) {
    const notes = [...model.reasons];
    if (model.learning && model.status !== "learning") notes.push("learning baseline");
    const suffix = notes.length === 0 ? "" : `  ${notes.join("; ")}`;
    lines.push(`│ ${paint("●", model.status, color)} ${model.model}  ${paint(model.status, model.status, color)}${suffix}`);
    lines.push(`│     last ${minutes(healthReport.currentMs).padEnd(4)} ${statsLine(model.current)}`);
    lines.push(`│     baseline ${statsLine(model.baseline)}`);
  }
  lines.push("└");
  return lines.join("\n");
}

export function renderCards(healthReport, { demo = false, color = false, storePath = "" } = {}) {
  const days = Math.round(healthReport.baselineMs / 86_400_000);
  const title = `tracefleet-health  ${healthReport.at.replace("T", " ").slice(0, 19)}Z${demo ? "  DEMO" : ""}`;
  const subtitle = `last ${minutes(healthReport.currentMs)} vs the ${days} days before  ·  ${storePath}`;
  if (healthReport.providers.length === 0) {
    return [title, subtitle, "", "No calls yet. Point Claude Code at the collector to see providers here."].join("\n");
  }
  return [title, subtitle, "", ...healthReport.providers.map((p) => card(p, healthReport, color))].join("\n");
}
