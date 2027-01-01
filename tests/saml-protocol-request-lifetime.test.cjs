"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const https = require("node:https");
const { syncBuiltinESMExports } = require("node:module");
const protocol = require("../.test-dist/lib/server/auth/saml-protocol-service-client.js");

const tick = () => new Promise(resolve => setImmediate(resolve));
const input = { tenantId: "synthetic-tenant", providerId: "synthetic-provider", browserCorrelationValue: "C".repeat(43) };

function harness(t) {
  const keys = ["HELIXIS_SAML_PROTOCOL_SERVICE_URL", "HELIXIS_SAML_PROTOCOL_CLIENT_CERT_PEM", "HELIXIS_SAML_PROTOCOL_CLIENT_KEY_PEM", "HELIXIS_SAML_PROTOCOL_CA_PEM"];
  const previous = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  const original = https.request;
  process.env[keys[0]] = "https://synthetic.example.test";
  for (const key of keys.slice(1)) process.env[key] = "synthetic-test-only";
  const req = new EventEmitter();
  req.destroyed = false;
  req.write = (body, cb) => { req.body = body; req.writeCallback = cb; return true; };
  req.end = () => {};
  req.destroy = () => { req.destroyed = true; return req; };
  let receive;
  https.request = (_options, callback) => { receive = callback; return req; };
  syncBuiltinESMExports();
  t.after(() => {
    https.request = original;
    syncBuiltinESMExports();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  return { req, respond(status = 200) {
    const response = new EventEmitter();
    response.statusCode = status;
    response.headers = { "content-type": "application/json" };
    response.destroy = () => { response.destroyed = true; };
    receive(response);
    if (!response.destroyed) {
      response.emit("data", Buffer.from('{"providerVersion":7}'));
      response.complete = true;
      response.emit("end");
    }
  }};
}

function observe(promise) {
  const state = { settled: false, result: undefined };
  state.done = promise.then(value => { state.settled = true; state.result = value; }, error => { state.settled = true; state.error = error; });
  return state;
}

test("early successful HTTP response waits for write release before clearing JSON", async t => {
  const h = harness(t);
  const state = observe(protocol.startSamlAuthentication(input));
  const expected = Buffer.from(JSON.stringify(input));
  h.respond();
  await tick();
  assert.equal(state.settled, false);
  assert.deepEqual(h.req.body, expected);
  h.req.writeCallback();
  await state.done;
  assert.equal(state.result.providerVersion, 7);
  assert.deepEqual(h.req.body, Buffer.alloc(expected.length));
});

test("early non-success response does not return borrowed form bytes until terminal close", async t => {
  const h = harness(t);
  const raw = Buffer.from("SAMLResponse=synthetic");
  const original = Buffer.from(raw);
  const state = observe(protocol.validateSamlResponse({ ...input, rawFormBody: raw }).finally(() => raw.fill(0)));
  h.respond(503);
  await tick();
  assert.equal(h.req.destroyed, true);
  assert.equal(state.settled, false);
  assert.deepEqual(raw, original);
  h.req.emit("close");
  await state.done;
  assert.ok(state.error instanceof protocol.SamlProtocolServiceError);
  assert.deepEqual(raw, Buffer.alloc(original.length));
});

test("timeout does not clear a queued client-owned payload before failed write release", async t => {
  const h = harness(t);
  const state = observe(protocol.startSamlAuthentication(input));
  const expected = Buffer.from(h.req.body);
  h.req.emit("timeout");
  await tick();
  assert.equal(h.req.destroyed, true);
  assert.equal(state.settled, false);
  assert.deepEqual(h.req.body, expected);
  h.req.writeCallback(new Error("synthetic write failure"));
  await state.done;
  assert.ok(state.error instanceof protocol.SamlProtocolServiceError);
  assert.deepEqual(h.req.body, Buffer.alloc(expected.length));
});

test("terminal close before write completion rejects even an early successful response", async t => {
  const h = harness(t);
  const state = observe(protocol.startSamlAuthentication(input));
  h.respond();
  await tick();
  h.req.emit("close");
  await state.done;
  assert.ok(state.error instanceof protocol.SamlProtocolServiceError);
  assert.deepEqual(h.req.body, Buffer.alloc(h.req.body.length));
});

test("synchronous submission failure waits for transport close", async t => {
  const h = harness(t);
  h.req.end = () => { throw new Error("synthetic submission failure"); };
  const state = observe(protocol.startSamlAuthentication(input));
  const expected = Buffer.from(h.req.body);
  await tick();
  assert.equal(h.req.destroyed, true);
  assert.equal(state.settled, false);
  assert.deepEqual(h.req.body, expected);
  h.req.emit("close");
  await state.done;
  assert.ok(state.error instanceof protocol.SamlProtocolServiceError);
  assert.deepEqual(h.req.body, Buffer.alloc(expected.length));
});
