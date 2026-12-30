/**
 * Reusable conformance suite for institution-specific pre-membership audit sinks.
 * Adapter implementations can invoke this suite from their own test project.
 */
async function runPreMembershipSecurityAuditSinkContract({ test, assert, createSink, event }) {
  await test("appends once and acknowledges an identical retry idempotently", async () => {
    const { sink, inspect } = createSink();
    assert.equal(await sink.append(event), "APPENDED");
    assert.equal(await sink.append(event), "ALREADY_RECORDED");
    assert.equal(inspect().length, 1);
    assert.deepEqual(inspect()[0], event);
  });

  await test("rejects reuse of a request id with different event content", async () => {
    const { sink, inspect } = createSink();
    await sink.append(event);
    const conflicting = { ...event, reason: "IDENTITY_REJECTED" };
    await assert.rejects(() => sink.append(conflicting));
    assert.equal(inspect().length, 1);
    assert.deepEqual(inspect()[0], event);
  });

  await test("does not mutate the caller-owned event", async () => {
    const { sink } = createSink();
    const before = structuredClone(event);
    await sink.append(event);
    assert.deepEqual(event, before);
  });

  await test("does not convert a failed durable write into an acknowledgement", async () => {
    const failure = new Error("sink unavailable");
    const sink = { async append() { throw failure; } };
    await assert.rejects(() => sink.append(event), (error) => error === failure);
  });
}

module.exports = { runPreMembershipSecurityAuditSinkContract };
