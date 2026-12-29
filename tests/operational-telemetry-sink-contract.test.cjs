const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createOperationalTelemetryEvent,
} = require("../.test-dist/lib/server/clinical/operational-telemetry.js");
const {
  runOperationalTelemetrySinkContract,
} = require("./helpers/operational-telemetry-sink-contract.cjs");
const {
  createInMemoryBoundedOperationalTelemetrySink,
} = require("./fixtures/in-memory-operational-telemetry-sink.cjs");

function createEvent(index) {
  const second = String(index % 60).padStart(2, "0");
  return createOperationalTelemetryEvent({
    occurredAt: `2026-12-29T15:00:${second}.000Z`,
    operation: "CLAIM_PROOF_READ_ONE",
    outcome: index % 2 === 0 ? "SUCCESS" : "DENIED",
    durationMs: index,
  });
}

runOperationalTelemetrySinkContract({
  test,
  assert,
  createSink: createInMemoryBoundedOperationalTelemetrySink,
  createEvent,
  capacity: 3,
});

test("synthetic queue rejects invalid or unbounded capacities", () => {
  for (const capacity of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 10001]) {
    assert.throws(
      () => createInMemoryBoundedOperationalTelemetrySink({ capacity }),
      /capacity must be an integer/,
    );
  }
});
