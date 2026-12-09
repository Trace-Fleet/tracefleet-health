const ANY_VALUE = {
  stringValue: (value) => value,
  boolValue: (value) => value,
  intValue: (value) => Number(value),
  doubleValue: (value) => Number(value),
  bytesValue: (value) => value,
  arrayValue: (value) => (value.values ?? []).map(unwrap),
  kvlistValue: (value) => toObject(value.values),
};

function unwrap(anyValue) {
  const kind = Object.keys(anyValue ?? {}).find((key) => Object.hasOwn(ANY_VALUE, key));
  return kind === undefined ? null : ANY_VALUE[kind](anyValue[kind]);
}

function toObject(keyValues) {
  return Object.fromEntries((keyValues ?? []).map(({ key, value }) => [key, unwrap(value)]));
}

export function parseLogsRequest(request) {
  return (request?.resourceLogs ?? []).flatMap((resourceLogs) =>
    (resourceLogs.scopeLogs ?? []).flatMap((scopeLogs) =>
      (scopeLogs.logRecords ?? []).map((record) => ({
        name: typeof record.eventName === "string" && record.eventName !== "" ? record.eventName : unwrap(record.body),
        attributes: toObject(record.attributes),
        timeUnixNano: record.timeUnixNano ?? null,
      })),
    ),
  );
}
