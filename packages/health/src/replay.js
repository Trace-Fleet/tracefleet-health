import { fleetMap } from "./fleet.js";
import { orderCalls } from "./order.js";

function countAtOrBefore(sorted, atMs) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid].atMs <= atMs) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function createReplay(calls, { fromMs = -Infinity, toMs = Infinity } = {}) {
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) throw new Error("replay range needs numeric bounds.");
  const events = orderCalls(calls);
  const domainEnds = [];
  events.forEach((call, index) => {
    if (call.atMs >= fromMs && call.atMs <= toMs) domainEnds.push(index);
  });
  const count = domainEnds.length;
  const domain = domainEnds.map((index) => events[index]);

  function timeAt(cursor) {
    if (!Number.isInteger(cursor) || cursor < 0 || cursor > count) {
      throw new RangeError(`cursor takes a whole number from 0 to ${count}.`);
    }
    if (count === 0) {
      if (events.length === 0) return null;
      return Number.isFinite(toMs) ? toMs : events.at(-1).atMs;
    }
    return cursor === 0 ? domain[0].atMs - 1 : domain[cursor - 1].atMs;
  }

  function fleetAt(atMs, options = {}) {
    const prefix = events.slice(0, countAtOrBefore(events, atMs));
    return fleetMap(prefix, { ...options, nowMs: atMs });
  }

  function fleetAtCursor(cursor, options = {}) {
    const atMs = timeAt(cursor);
    if (atMs === null) return null;
    const end = count === 0 ? countAtOrBefore(events, atMs) : cursor === 0 ? domainEnds[0] : domainEnds[cursor - 1] + 1;
    return fleetMap(events.slice(0, end), { ...options, nowMs: atMs });
  }

  return {
    count,
    firstAtMs: count === 0 ? null : domain[0].atMs,
    lastAtMs: count === 0 ? null : domain[count - 1].atMs,
    cursorAt: (atMs) => countAtOrBefore(domain, atMs),
    timeAt,
    fleetAt,
    fleetAtCursor,
  };
}
