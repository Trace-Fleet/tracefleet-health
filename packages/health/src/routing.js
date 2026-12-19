import { PROVIDERS } from "./providers.js";

export const LOW_QUOTA_PERCENT = 80;

const KNOWN = new Set(PROVIDERS.map((provider) => provider.id));
const DEGRADED = new Set(["failing", "slower"]);
const QUOTA_WINDOWS = ["session", "weekly", "monthly"];

export function tightestQuota(limits) {
  if (!limits) return null;
  const meters = QUOTA_WINDOWS.filter((window) => limits[window]).map((window) => ({
    window,
    usedPercent: Math.min(100, Math.round(limits[window].percent * 100)),
  }));
  if (meters.length === 0) return null;
  const { window, usedPercent } = meters.reduce((worst, meter) => (meter.usedPercent > worst.usedPercent ? meter : worst));
  return { window, usedPercent, leftPercent: 100 - usedPercent, stale: limits.status === "stale" };
}

function lowQuota(quota) {
  return Boolean(quota) && quota.usedPercent >= LOW_QUOTA_PERCENT;
}

export function headroom(state, quota) {
  if (DEGRADED.has(state)) return { level: "degraded", quota };
  if (lowQuota(quota)) return { level: "low", quota };
  if (state === "idle") return { level: "underused", quota };
  if (state === "normal" && quota) return { level: "open", quota };
  return { level: "unknown", quota };
}

export function canUseNext(card) {
  if (!KNOWN.has(card.id)) return false;
  if (card.state === "normal") return true;
  return card.state === "idle" && card.weekCalls > 0 && !lowQuota(card.headroom?.quota);
}

function quotaLeft({ leftPercent, window }) {
  return `${leftPercent}% of its ${window} quota left`;
}

export function blockedReason(card, phrase) {
  const quota = card.headroom?.quota;
  return card.state === "idle" && lowQuota(quota) ? `${phrase} with only ${quotaLeft(quota)}` : phrase;
}

export function byHeadroom(a, b) {
  const left = (card) => card.headroom.quota?.leftPercent ?? -1;
  return Number(b.state === "normal") - Number(a.state === "normal") || left(b) - left(a);
}

export function recommend(card, cards, phraseOf) {
  const { quota } = card.headroom;
  const degraded = DEGRADED.has(card.state);
  if (!degraded && !lowQuota(quota)) return null;
  const [target] = cards.filter((c) => c.id !== card.id && c.useNext && !lowQuota(c.headroom.quota)).toSorted(byHeadroom);
  if (!target) return null;
  const problem = degraded ? `is ${phraseOf(card)}` : `has ${quotaLeft(quota)}`;
  const offer = `is ${phraseOf(target)}${target.headroom.quota ? ` with ${quotaLeft(target.headroom.quota)}` : ""}`;
  return {
    id: target.id,
    name: target.name,
    headroom: target.headroom,
    reason: `${card.name} ${problem}; ${target.name} ${offer}.`,
  };
}
