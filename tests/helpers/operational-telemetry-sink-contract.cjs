/**
 * Reusable conformance suite for implementations of OperationalTelemetrySink.
 *
 * createSink({ capacity }) must return:
 *   { sink: { emit(event) }, snapshot() }
 * snapshot() must return a read-only copy of the queue contents.
 * createEvent(index) must return a valid, immutable telemetry event.
 */
function runOperationalTelemetrySinkContract({
  test,
  assert,
  createSink,
  createEvent,
  capacity = 2,
}) {
  if (!Number.isSafeInteger(capacity) || capacity < 1) {
    throw new RangeError("Conformance capacity must be a positive safe integer.");
  }

  test("accepts events up to capacity and drops newest events when full", () => {
    const { sink, snapshot } = createSink({ capacity });
    assert.equal(typeof sink?.emit, "function");
    assert.equal(typeof snapshot, "function");

    const accepted = Array.from({ length: capacity }, (_, index) => createEvent(index));
    for (const event of accepted) {
      const result = sink.emit(event);
      assert.equal(result, "ACCEPTED");
      assert.equal(
        result !== null && typeof result === "object" && typeof result.then === "function",
        false,
        "emit must return synchronously, not a Promise or thenable",
      );
    }

    const overflowEvent = createEvent(capacity);
    const overflowBefore = structuredClone(overflowEvent);
    assert.equal(sink.emit(overflowEvent), "DROPPED");
    assert.deepEqual(overflowEvent, overflowBefore, "a dropped event must not be mutated");

    const queued = snapshot();
    assert.ok(queued.length <= capacity, "queue length must never exceed configured capacity");
    assert.equal(queued.length, capacity);
    assert.deepEqual(
      queued,
      accepted,
      "dropping a new event must not evict or overwrite previously accepted events",
    );
  });

  test("does not return a thenable or defer acknowledgement", () => {
    const { sink, snapshot } = createSink({ capacity });
    const result = sink.emit(createEvent(0));
    assert.equal(result, "ACCEPTED");
    assert.equal(
      result !== null && (typeof result === "object" || typeof result === "function") &&
        typeof result.then === "function",
      false,
    );
    assert.equal(snapshot().length, 1);
  });

  test("does not mutate accepted caller-owned immutable events", () => {
    const { sink, snapshot } = createSink({ capacity });
    const event = createEvent(1);
    assert.equal(Object.isFrozen(event), true, "test event must be immutable at its source");
    const before = structuredClone(event);

    assert.equal(sink.emit(event), "ACCEPTED");
    assert.deepEqual(event, before, "sink must not mutate the caller-owned event");
    assert.deepEqual(snapshot(), [before]);
  });


  test("queue inspection returns a snapshot rather than mutable internal storage", () => {
    const { sink, snapshot } = createSink({ capacity });
    const event = createEvent(4);
    assert.equal(sink.emit(event), "ACCEPTED");

    const exposed = snapshot();
    exposed.length = 0;
    exposed.push(createEvent(5));

    assert.deepEqual(snapshot(), [event]);
  });

  test("preserves accepted events and queue bounds across repeated overflow", () => {
    const { sink, snapshot } = createSink({ capacity });
    const accepted = Array.from({ length: capacity }, (_, index) => createEvent(index + 2));
    accepted.forEach((event) => assert.equal(sink.emit(event), "ACCEPTED"));

    for (let index = 0; index < capacity * 3; index += 1) {
      assert.equal(sink.emit(createEvent(index + capacity + 2)), "DROPPED");
      assert.ok(snapshot().length <= capacity);
    }
    assert.deepEqual(snapshot(), accepted);
  });
}

module.exports = { runOperationalTelemetrySinkContract };
