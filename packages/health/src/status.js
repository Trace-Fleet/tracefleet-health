import { minutes, modelLabel, statsLine } from "./format.js";
import { STATUSES } from "./engine.js";

function tooltip(provider, currentMs, baselineMs) {
  const lines = [`${provider.provider}: ${provider.status}`];
  for (const model of provider.models) {
    lines.push(modelLabel(model));
    lines.push(`  last ${minutes(currentMs)}: ${statsLine(model.current)}`);
    lines.push(`  baseline ${Math.round(baselineMs / 86_400_000)}d: ${statsLine(model.baseline)}`);
  }
  return lines.join("\n");
}

export function statusJson(healthReport, { demo = false } = {}) {
  const providers = healthReport.providers.map((provider) => ({
    provider: provider.provider,
    text: demo ? `${provider.provider} (demo)` : provider.provider,
    tooltip: tooltip(provider, healthReport.currentMs, healthReport.baselineMs),
    class: provider.status,
  }));
  const overall = providers.reduce(
    (a, p) => (STATUSES.indexOf(p.class) > STATUSES.indexOf(a) ? p.class : a),
    "idle",
  );
  return { at: healthReport.at, demo, class: overall, providers };
}
