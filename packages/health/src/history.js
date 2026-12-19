import { callKey, orderCalls } from "./order.js";
import { readCalls } from "./store.js";
import { readSnapshots } from "./flight.js";

function countBy(calls) {
  const counts = new Map();
  for (const call of calls) {
    const key = callKey(call);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function mergeHistory(storeCalls, snapshots) {
  const stored = countBy(storeCalls);
  const needed = new Map();
  const sample = new Map();
  for (const snapshot of snapshots) {
    for (const [key, count] of countBy(snapshot.calls)) needed.set(key, Math.max(needed.get(key) ?? 0, count));
    for (const call of snapshot.calls) sample.set(callKey(call), call);
  }
  const extra = [];
  for (const [key, count] of needed) {
    for (let i = (stored.get(key) ?? 0); i < count; i += 1) extra.push(sample.get(key));
  }
  return orderCalls([...storeCalls, ...extra]);
}

export async function loadHistory({ storePath, flightDir, includeSnapshots = true }) {
  const storeCalls = await readCalls(storePath);
  const snapshots = includeSnapshots ? await readSnapshots(flightDir) : [];
  return {
    calls: mergeHistory(storeCalls, snapshots),
    storeCount: storeCalls.length,
    snapshots: snapshots.map(({ name, reason, frozenAt, calls }) => ({ name, reason, frozenAt, calls })),
  };
}
