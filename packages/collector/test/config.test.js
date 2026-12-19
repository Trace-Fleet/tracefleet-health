import { test } from "node:test";
import assert from "node:assert/strict";
import { configFrom, InvalidConfig, storePathFrom } from "../src/config.js";

const HOME = "/home/someone";

test("an unset or empty port uses 4318", () => {
  assert.equal(configFrom({}, HOME).port, 4318);
  assert.equal(configFrom({ TRACEFLEET_HEALTH_PORT: "" }, HOME).port, 4318);
});

test("a valid port is used as given", () => {
  assert.equal(configFrom({ TRACEFLEET_HEALTH_PORT: "43999" }, HOME).port, 43999);
});

test("a port that is not a whole number from 1 to 65535 is rejected", () => {
  for (const value of ["abc", "0", "70000", "43.5", "-1"]) {
    assert.throws(() => configFrom({ TRACEFLEET_HEALTH_PORT: value }, HOME), InvalidConfig, value);
  }
});

test("the store defaults under XDG_STATE_HOME, then ~/.local/state", () => {
  assert.equal(configFrom({}, HOME).storePath, "/home/someone/.local/state/tracefleet-health/calls.jsonl");
  assert.equal(configFrom({ XDG_STATE_HOME: "/state" }, HOME).storePath, "/state/tracefleet-health/calls.jsonl");
  assert.equal(configFrom({ TRACEFLEET_HEALTH_STORE: "/tmp/c.jsonl" }, HOME).storePath, "/tmp/c.jsonl");
});

test("the flight recorder directory defaults beside the store, and TRACEFLEET_FLIGHT_DIR overrides it", () => {
  assert.equal(configFrom({}, HOME).flightDir, "/home/someone/.local/state/tracefleet-health/flight");
  assert.equal(configFrom({ XDG_STATE_HOME: "/state" }, HOME).flightDir, "/state/tracefleet-health/flight");
  assert.equal(configFrom({ TRACEFLEET_FLIGHT_DIR: "/tmp/flight" }, HOME).flightDir, "/tmp/flight");
});

test("storePathFrom gives the store path without reading the port", () => {
  const env = { TRACEFLEET_HEALTH_PORT: "abc", XDG_STATE_HOME: "" };
  assert.equal(storePathFrom(env, HOME), "/home/someone/.local/state/tracefleet-health/calls.jsonl");
  assert.equal(storePathFrom({ TRACEFLEET_HEALTH_STORE: "/tmp/c.jsonl" }, HOME), "/tmp/c.jsonl");
});
