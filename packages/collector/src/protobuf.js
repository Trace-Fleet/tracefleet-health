class MalformedProtobuf extends Error {}

function fields(buffer) {
  if (!Buffer.isBuffer(buffer)) throw new MalformedProtobuf("Expected a length-delimited field.");
  const list = [];
  let at = 0;
  const varint = () => {
    let value = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (at >= buffer.length) break;
      const byte = buffer[at++];
      value |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return value;
    }
    throw new MalformedProtobuf("Truncated varint.");
  };
  const take = (length) => {
    if (at + length > buffer.length) throw new MalformedProtobuf("Truncated field.");
    at += length;
    return buffer.subarray(at - length, at);
  };
  const WIRE_TYPES = {
    0: varint,
    1: () => take(8),
    2: () => take(Number(varint())),
    5: () => take(4),
  };
  while (at < buffer.length) {
    const tag = varint();
    const wireType = Number(tag & 7n);
    if (!Object.hasOwn(WIRE_TYPES, wireType)) throw new MalformedProtobuf(`Unsupported wire type ${wireType}.`);
    list.push({ number: Number(tag >> 3n), value: WIRE_TYPES[wireType]() });
  }
  return list;
}

const all = (list, number) => list.filter((field) => field.number === number).map((field) => field.value);
const last = (list, number) => all(list, number).at(-1);
function text(bytes) {
  if (!Buffer.isBuffer(bytes)) throw new MalformedProtobuf("Expected a string field.");
  return bytes.toString("utf8");
}

const ANY_VALUE = {
  1: (value) => ({ stringValue: text(value) }),
  2: (value) => ({ boolValue: value === 1n }),
  3: (value) => ({ intValue: BigInt.asIntN(64, value).toString() }),
  4: (value) => ({ doubleValue: value.readDoubleLE(0) }),
  5: (value) => ({ arrayValue: { values: all(fields(value), 1).map(anyValue) } }),
  6: (value) => ({ kvlistValue: { values: all(fields(value), 1).map(keyValue) } }),
  7: (value) => ({ bytesValue: value.toString("base64") }),
};

function anyValue(bytes) {
  const field = fields(bytes).findLast((candidate) => Object.hasOwn(ANY_VALUE, candidate.number));
  return field === undefined ? {} : ANY_VALUE[field.number](field.value);
}

function keyValue(bytes) {
  const list = fields(bytes);
  const value = last(list, 2);
  return { key: text(last(list, 1) ?? Buffer.alloc(0)), value: value === undefined ? {} : anyValue(value) };
}

function logRecord(bytes) {
  const list = fields(bytes);
  const time = last(list, 1);
  const body = last(list, 5);
  const eventName = last(list, 12);
  return {
    timeUnixNano: time === undefined ? null : time.readBigUInt64LE(0).toString(),
    body: body === undefined ? undefined : anyValue(body),
    attributes: all(list, 6).map(keyValue),
    eventName: eventName === undefined ? undefined : text(eventName),
  };
}

export function decodeLogsRequest(bytes) {
  return {
    resourceLogs: all(fields(bytes), 1).map((resourceLogs) => ({
      scopeLogs: all(fields(resourceLogs), 2).map((scopeLogs) => ({
        logRecords: all(fields(scopeLogs), 2).map(logRecord),
      })),
    })),
  };
}

function fixed64(bytes) {
  return Buffer.isBuffer(bytes) && bytes.length === 8 ? bytes.readBigUInt64LE(0).toString() : null;
}

function span(bytes) {
  const list = fields(bytes);
  const status = last(list, 15);
  const statusFields = status === undefined ? [] : fields(status);
  const code = last(statusFields, 3);
  const message = last(statusFields, 2);
  return {
    name: text(last(list, 5) ?? Buffer.alloc(0)),
    startTimeUnixNano: fixed64(last(list, 7)),
    endTimeUnixNano: fixed64(last(list, 8)),
    attributes: all(list, 9).map(keyValue),
    status: typeof code === "bigint" ? { code: Number(code), message: message === undefined ? undefined : text(message) } : undefined,
  };
}

export function decodeTracesRequest(bytes) {
  return {
    resourceSpans: all(fields(bytes), 1).map((resourceSpans) => ({
      scopeSpans: all(fields(resourceSpans), 2).map((scopeSpans) => ({
        spans: all(fields(scopeSpans), 2).map(span),
      })),
    })),
  };
}
