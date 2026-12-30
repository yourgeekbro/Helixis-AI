const test = require("node:test");
const assert = require("node:assert/strict");
const {
  isPublicOidcAddress,
  validateOidcResolvedAddresses,
} = require("../.test-dist/lib/server/auth/oidc-http-network-policy.js");

test("allows ordinary public IPv4 and IPv6 unicast addresses", () => {
  assert.equal(isPublicOidcAddress("1.1.1.1"), true);
  assert.equal(isPublicOidcAddress("8.8.8.8"), true);
  assert.equal(isPublicOidcAddress("2606:4700:4700::1111"), true);
  assert.equal(isPublicOidcAddress("2001:4860:4860::8888"), true);
});

test("rejects private, loopback, link-local and reserved IPv4 ranges", () => {
  for (const address of [
    "0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1",
    "169.254.1.1", "172.16.0.1", "172.31.255.254",
    "192.0.2.1", "192.168.1.1", "198.18.0.1",
    "198.51.100.1", "203.0.113.1", "224.0.0.1", "240.0.0.1",
  ]) assert.equal(isPublicOidcAddress(address), false, address);
});

test("rejects unspecified, loopback, link-local, unique-local and special IPv6 ranges", () => {
  for (const address of [
    "::", "::1", "fe80::1", "fc00::1", "fd12:3456::1",
    "ff02::1", "2001:db8::1", "2001:2::1", "2002::1",
    "3fff::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1",
  ]) assert.equal(isPublicOidcAddress(address), false, address);
});

test("rejects malformed addresses and IPv6 zone identifiers", () => {
  for (const address of ["not-an-ip", "256.1.1.1", "2001:::1", "fe80::1%eth0"]) {
    assert.equal(isPublicOidcAddress(address), false, address);
  }
});

test("rejects local hostnames and DNS answer sets containing any non-public address", () => {
  assert.throws(() => validateOidcResolvedAddresses("localhost", [
    { address: "127.0.0.1", family: 4 },
  ]), /HOST_NOT_PUBLIC/);
  assert.throws(() => validateOidcResolvedAddresses("id.example.test", [
    { address: "1.1.1.1", family: 4 },
    { address: "10.0.0.5", family: 4 },
  ]), /ADDRESS_NOT_PUBLIC/);
  assert.throws(() => validateOidcResolvedAddresses("id.example.test", []), /ADDRESS_NOT_PUBLIC/);
});

test("returns only validated public answers for pinning into the HTTPS connection", () => {
  const result = validateOidcResolvedAddresses("id.example.test", [
    { address: "1.1.1.1", family: 4 },
    { address: "2606:4700:4700::1111", family: 6 },
  ]);
  assert.deepEqual(result, [
    { address: "1.1.1.1", family: 4 },
    { address: "2606:4700:4700::1111", family: 6 },
  ]);
});

test("calculates a positive remaining absolute request budget", () => {
  const { remainingOidcRequestTimeoutMs } = require("../.test-dist/lib/server/auth/oidc-http-network-policy.js");
  assert.equal(remainingOidcRequestTimeoutMs(9000, 2500), 6500);
});

test("rejects an expired or invalid absolute request deadline", () => {
  const { remainingOidcRequestTimeoutMs } = require("../.test-dist/lib/server/auth/oidc-http-network-policy.js");
  assert.throws(() => remainingOidcRequestTimeoutMs(1000, 1000), /OIDC_REQUEST_TIMEOUT/);
  assert.throws(() => remainingOidcRequestTimeoutMs(Number.NaN, 0), /OIDC_REQUEST_DEADLINE_INVALID/);
});
