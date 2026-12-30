const test = require("node:test");
const assert = require("node:assert/strict");
const { resolvePublicOidcHost } = require("../.test-dist/lib/server/auth/oidc-http-network-policy.js");

test("bounds DNS resolution and fails closed with a stable timeout error", async () => {
  const started = Date.now();
  await assert.rejects(
    resolvePublicOidcHost("id.example.test", () => new Promise(() => {}), 20),
    /OIDC_DNS_RESOLUTION_TIMEOUT/,
  );
  assert.ok(Date.now() - started < 1000);
});

test("returns validated addresses when DNS resolves within the deadline", async () => {
  const result = await resolvePublicOidcHost(
    "id.example.test",
    async () => [{ address: "1.1.1.1", family: 4 }],
    100,
  );
  assert.deepEqual(result, [{ address: "1.1.1.1", family: 4 }]);
});

test("validates IP literals without invoking DNS", async () => {
  let called = false;
  const result = await resolvePublicOidcHost("1.1.1.1", async () => {
    called = true;
    return [];
  });
  assert.equal(called, false);
  assert.deepEqual(result, [{ address: "1.1.1.1", family: 4 }]);
});
