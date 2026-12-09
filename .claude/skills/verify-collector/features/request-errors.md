# Reject what it cannot read

When an exporter sends something the collector cannot use, the user gets a JSON error that says what to fix, and nothing is written to the store. The checks run in order: unknown method or path, then content type, then body.

## Sub-features

- `reject-content-type` answers 415 with a hint naming `http/json` and `http/protobuf` unless the media type is `application/json` or `application/x-protobuf`. A missing header and `text/json` get 415.
- `reject-bad-protobuf` answers 400 `Body is not an OTLP logs request.` when a protobuf logs body is truncated or uses an unknown wire type.
- `reject-bad-json` answers 400 `Body is not valid JSON.` on all three signal paths.
- `reject-not-otlp` answers 400 `Body is not an OTLP logs request.` when `resourceLogs` is present but malformed, such as an object instead of an array. JSON with no `resourceLogs` at all, such as `{}`, answers 200 and stores nothing.
- `reject-unknown-path` answers 404 `Not found.` for any other path or any method but POST, before the content type is checked.

## How to get to it (user POV)

- Set an exporter to gRPC or a content type the collector does not read, or send a corrupt body.

## Driving it with verify-collector

Preconditions:

- A fresh launch, doctor clean. Take a `$V store "$RUN"` snapshot first so you can show nothing changed.

- **Unknown content type.** Run `$V post "$RUN" logs logs.json text/plain`. Output `status 415` and a message naming `http/json or http/protobuf`.
- **Bad protobuf.** Run `printf '\x0a\xc8\x01\x08' > "$RUN/bad.pb"` then `$V post "$RUN" logs "$RUN/bad.pb" application/x-protobuf`. Output `status 400` and `Body is not an OTLP logs request.`
- **Bad JSON.** Run `printf '{not json' > "$RUN/bad.json"` then `$V post "$RUN" logs "$RUN/bad.json"`. Output `status 400` and `Body is not valid JSON.`
- **Not OTLP.** Run `printf '{"resourceLogs":{}}' > "$RUN/not-otlp.json"` then `$V post "$RUN" logs "$RUN/not-otlp.json"`. Output `status 400` and `Body is not an OTLP logs request.`
- **Empty logs request.** Run `printf '{}' > "$RUN/empty.json"` then `$V post "$RUN" logs "$RUN/empty.json"`. Output `status 200` and `response {}`.
- **Unknown path.** Run `$V post "$RUN" spans logs.json text/plain`. Output `status 404` and `Not found.`, so the path check comes before the content type.
- **Wrong method.** Run `curl -s -w ' %{http_code}\n' "$URL/v1/logs"`. Output `{"message":"Not found."} 404`.
- **Nothing stored.** Run `$V store "$RUN"`. The line count matches the snapshot from before.

## Gotchas

- `$V claude` always exports `http/json`, so the content-type cases go through `post`. Say so in the proof.
- A `charset` parameter and any letter case are fine: `application/json; charset=utf-8` is accepted.
- A 500 `Could not store the request.` means the store write failed, for example an unwritable store path. It is not a request error.
