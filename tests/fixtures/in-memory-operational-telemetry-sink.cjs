/**
 * Synthetic bounded FIFO queue used only to exercise the reusable telemetry
 * sink contract. This is not a production queue or an exporter.
 */
function createInMemoryBoundedOperationalTelemetrySink({ capacity } = {}) {
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 10000) {
    throw new RangeError("Telemetry queue capacity must be an integer from 1 to 10000.");
  }

  const queue = [];
  const sink = Object.freeze({
    emit(event) {
      if (queue.length >= capacity) return "DROPPED";
      queue.push(event);
      return "ACCEPTED";
    },
  });

  return {
    sink,
    snapshot() {
      return queue.slice();
    },
  };
}

module.exports = { createInMemoryBoundedOperationalTelemetrySink };
