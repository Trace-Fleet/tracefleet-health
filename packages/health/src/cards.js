import { seconds } from "./view.js";

const COLORS = { good: "32", warning: "33", urgent: "31", muted: "90", foreground: "37" };
const BLOCKS = "▁▂▃▄▅▆▇█";
const PROGRESS_WIDTH = 20;

function paint(text, role, color) {
  return color ? `\x1b[${COLORS[role]}m${text}\x1b[0m` : text;
}

function sparkline({ points, band }) {
  const values = [...points.filter((v) => v !== null), ...(band ? [band.lowMs, band.highMs] : [])];
  const low = Math.min(...values);
  const span = Math.max(1, Math.max(...values) - low);
  const line = points.map((v) => (v === null ? " " : BLOCKS[Math.round(((v - low) / span) * (BLOCKS.length - 1))])).join("");
  if (!band) return line;
  const [from, to] = [seconds(band.lowMs), seconds(band.highMs)];
  return `${line}  ${band.label} ${from === to ? from : `${from}–${to}`}`;
}

function progress({ seen, needed, text }) {
  const filled = Math.round(Math.min(1, seen / needed) * PROGRESS_WIDTH);
  return `${text}  ${"█".repeat(filled)}${"░".repeat(PROGRESS_WIDTH - filled)}`;
}

function detail({ label, value, severity }, color) {
  const text = `${label} ${value}`;
  return severity && color ? `\x1b[1;${COLORS[severity]}m${text}\x1b[0m` : text;
}

function details(items, color) {
  const words = items.map((d) => detail(d, color));
  return [words.slice(0, 3).join(" · "), words.slice(3).join(" · ")];
}

function card(c, color) {
  const subtitle = [c.maker, c.model, c.moreModels].filter((part) => part !== null).join(" · ");
  const body = [
    c.sentence,
    c.spark === null ? null : sparkline(c.spark),
    c.learning === null ? null : progress(c.learning),
    c.status,
    c.hint,
    ...(c.open ? details(c.details, color) : []),
  ].filter((line) => line !== null);
  const dot = paint(c.dot.hollow ? "○" : "●", c.dot.color, color);
  return [`┌ ${dot} ${c.name}  ${subtitle}  ${paint(c.pill.toUpperCase(), c.dot.color, color)}`, ...body.map((line) => `│ ${line}`), "└"].join("\n");
}

export function renderCards(view, { color = false, storePath = "" } = {}) {
  const at = `${view.at.replace("T", " ").slice(0, 16)} UTC`;
  const header = [view.title, `last ${view.window}`, at, storePath].filter(Boolean).join("  ·  ");
  return [header, view.summary, "", ...view.providers.map((c) => card(c, color))].join("\n");
}
