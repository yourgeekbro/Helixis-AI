const test = require("node:test");
const assert = require("node:assert/strict");
const { defineOidcTransactionStoreContract } = require("./helpers/oidc-transaction-store-contract.cjs");

/** Test-only fixture; never import this implementation into application code. */
class InMemoryTransactionStore {
  #transactions = new Map();
  async save(transaction) {
    if (this.#transactions.has(transaction.stateDigest)) throw new Error("duplicate state digest");
    this.#transactions.set(transaction.stateDigest, transaction);
  }
  async consume(stateDigest, now) {
    const transaction = this.#transactions.get(stateDigest);
    if (!transaction) return null;
    // Delete before resolving so simultaneous callers cannot both win.
    this.#transactions.delete(stateDigest);
    if (Date.parse(transaction.expiresAt) <= Date.parse(now)) return null;
    return transaction;
  }
}
let sequence = 0;
function makeTransaction(overrides = {}) {
  sequence += 1;
  return {
    stateDigest: `state-digest-${sequence}`,
    nonceDigest: `nonce-digest-${sequence}`,
    pkceVerifier: `test-only-verifier-${sequence}`,
    redirectUri: "https://helixis.example.test/api/auth/oidc/callback",
    createdAt: "2026-01-01T00:00:00.000Z",
    expiresAt: "2026-01-01T00:05:00.000Z",
    ...overrides,
  };
}
test("OIDC transaction-store contract", async (t) => {
  await defineOidcTransactionStoreContract({
    test: (name, fn) => t.test(name, fn),
    createStore: async () => new InMemoryTransactionStore(),
    makeTransaction,
  });
});
test("the reference fixture rejects duplicate state digests", async () => {
  const store = new InMemoryTransactionStore();
  const transaction = makeTransaction();
  await store.save(transaction);
  await assert.rejects(() => store.save(transaction), /duplicate state digest/);
});
