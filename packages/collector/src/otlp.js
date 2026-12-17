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

function statusCode(status) {
  const code = status?.code;
  if (code === 2 || code === "STATUS_CODE_ERROR") return 2;
  if (code === 1 || code === "STATUS_CODE_OK") return 1;
  return 0;
}

export function parseSpans(request) {
  return (request?.resourceSpans ?? []).flatMap((resourceSpans) =>
    (resourceSpans.scopeSpans ?? []).flatMap((scopeSpans) =>
      (scopeSpans.spans ?? []).map((span) => ({
        name: typeof span.name === "string" ? span.name : "",
        startTimeUnixNano: span.startTimeUnixNano ?? null,
        endTimeUnixNano: span.endTimeUnixNano ?? null,
        attributes: toObject(span.attributes),
        statusCode: statusCode(span.status),
        statusMessage: typeof span.status?.message === "string" ? span.status.message : null,
      })),
    ),
  );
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
