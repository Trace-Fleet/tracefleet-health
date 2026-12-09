export function ms(value) {
  if (value === null) return "-";
  return value >= 10_000 ? `${(value / 1000).toFixed(0)}s` : value >= 1000 ? `${(value / 1000).toFixed(1)}s` : `${Math.round(value)}ms`;
}

export function percent(value) {
  return value === null ? "-" : `${Math.round(value * 100)}%`;
}

export function usd(value) {
  return value === null ? "-" : value >= 1 ? `$${value.toFixed(2)}` : `$${value.toFixed(4)}`;
}

export function minutes(valueMs) {
  return `${Math.round(valueMs / 60_000)}m`;
}

export function statsLine(stats) {
  return `${stats.calls} ${stats.calls === 1 ? "call" : "calls"}  p50 ${ms(stats.p50Ms)}  p95 ${ms(stats.p95Ms)}  ttft ${ms(stats.ttftP50Ms)}  errors ${percent(stats.errorRate)}  cost/call ${usd(stats.costPerCallUsd)}`;
}
