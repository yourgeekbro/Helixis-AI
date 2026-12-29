/**
 * Reusable conformance checks for any OIDC authorization transaction store.
 * Import this helper from a provider adapter's test suite and pass its real
 * test-store factory. The companion in-memory implementation is test-only.
 */
async function defineOidcTransactionStoreContract({ test, createStore, makeTransaction }) {
  if (typeof test !== "function" || typeof createStore !== "function" || typeof makeTransaction !== "function") {
    throw new TypeError("test, createStore, and makeTransaction are required");
  }

  const cases = [
    ["returns null for an unknown state digest", async () => {
      const store = await createStore();
      assertNull(await store.consume("unknown-digest", "2026-01-01T00:00:00.000Z"));
    }],
    ["consumes a saved transaction exactly once", async () => {
      const store = await createStore();
      const transaction = makeTransaction();
      await store.save(transaction);
      const first = await store.consume(transaction.stateDigest, "2026-01-01T00:00:01.000Z");
      const second = await store.consume(transaction.stateDigest, "2026-01-01T00:00:01.000Z");
      if (!first || first.stateDigest !== transaction.stateDigest) throw new Error("first consume must return the matching transaction");
      assertNull(second);
    }],
    ["allows at most one winner for concurrent callback consumption", async () => {
      const store = await createStore();
      const transaction = makeTransaction();
      await store.save(transaction);
      const results = await Promise.all(Array.from({ length: 12 }, () =>
        store.consume(transaction.stateDigest, "2026-01-01T00:00:01.000Z")));
      const winners = results.filter(Boolean);
      if (winners.length !== 1) throw new Error(`expected exactly one concurrent consumer, received ${winners.length}`);
    }],
    ["rejects an expired transaction", async () => {
      const store = await createStore();
      const transaction = makeTransaction({
        createdAt: "2025-12-31T23:00:00.000Z",
        expiresAt: "2025-12-31T23:05:00.000Z",
      });
      await store.save(transaction);
      assertNull(await store.consume(transaction.stateDigest, "2026-01-01T00:00:00.000Z"));
    }],
  ];

  // Await every nested test registration/result so the parent test cannot
  // finish while child tests are still pending.
  await Promise.all(cases.map(([name, fn]) => test(name, fn)));
}

function assertNull(value) {
  if (value !== null) throw new Error("expected null for an absent, expired, or consumed transaction");
}
module.exports = { defineOidcTransactionStoreContract };
