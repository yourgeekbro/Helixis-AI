const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createBoundedOidcFetch } = require("../.test-dist/lib/server/auth/oidc-provider.js");

const PUBLIC_ANSWERS = [{ address: "1.1.1.1", family: 4 }];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeTransportRequest({ responseMode = "success", onRequest } = {}) {
  let interval;
  const request = new EventEmitter();
  request.setTimeout = (ms) => { request.inactivityTimeoutMs = ms; };
  request.write = () => {};
  request.end = () => {
    onRequest?.(request);
    if (responseMode === "hang") return;
    const response = new EventEmitter();
    response.statusCode = 200;
    response.headers = { "content-type": "application/json" };
    response.resume = () => {};
    response.destroy = () => {
      if (interval) clearInterval(interval);
      response.emit("error", new Error("RESPONSE_DESTROYED"));
    };
    queueMicrotask(() => {
      request.responseCallback(response);
      if (responseMode === "slow-drip") {
        interval = setInterval(() => response.emit("data", Buffer.from("x")), 4);
      } else {
        response.emit("data", Buffer.from("{\"ok\":true}"));
        response.emit("end");
      }
    });
  };
  request.destroy = (error) => {
    if (interval) clearInterval(interval);
    if (error) request.emit("error", error);
    request.emit("close");
  };
  return (_url, _options, callback) => {
    request.responseCallback = callback;
    return request;
  };
}

const fetchOptions = { method: "GET", headers: new Headers(), signal: undefined };

test("uses only the remaining absolute budget after DNS resolution", async () => {
  let observedDnsBudget = 0;
  let observedRequestBudget = 0;
  const fetch = createBoundedOidcFetch({
    timeoutMs: 120,
    resolveHost: async (_hostname, _lookup, budget) => {
      observedDnsBudget = budget;
      await delay(25);
      return PUBLIC_ANSWERS;
    },
    request: makeTransportRequest({
      onRequest: (request) => { observedRequestBudget = request.inactivityTimeoutMs; },
    }),
  });
  const response = await fetch("https://id.example.test/.well-known/openid-configuration", fetchOptions);
  assert.equal(response.status, 200);
  assert.ok(observedDnsBudget > 0 && observedDnsBudget <= 120);
  assert.ok(observedRequestBudget > 0 && observedRequestBudget < 120);
});

test("fails closed when DNS consumes the entire absolute deadline", async () => {
  let outboundRequests = 0;
  const fetch = createBoundedOidcFetch({
    timeoutMs: 20,
    resolveHost: async () => {
      await delay(35);
      return PUBLIC_ANSWERS;
    },
    request: makeTransportRequest({ onRequest: () => { outboundRequests += 1; } }),
  });
  await assert.rejects(fetch("https://id.example.test/token", fetchOptions), /OIDC_REQUEST_TIMEOUT/);
  assert.equal(outboundRequests, 0);
});

test("fails closed on DNS rejection without making an HTTPS request", async () => {
  let outboundRequests = 0;
  const fetch = createBoundedOidcFetch({
    resolveHost: async () => { throw new Error("OIDC_DNS_RESOLUTION_TIMEOUT"); },
    request: makeTransportRequest({ onRequest: () => { outboundRequests += 1; } }),
  });
  await assert.rejects(fetch("https://id.example.test/jwks", fetchOptions), /OIDC_DNS_RESOLUTION_TIMEOUT/);
  assert.equal(outboundRequests, 0);
});

test("absolute deadline stops a slow-drip response despite ongoing body activity", async () => {
  const fetch = createBoundedOidcFetch({
    timeoutMs: 45,
    resolveHost: async () => PUBLIC_ANSWERS,
    request: makeTransportRequest({ responseMode: "slow-drip" }),
  });
  const started = Date.now();
  await assert.rejects(fetch("https://id.example.test/token", fetchOptions), /OIDC_REQUEST_TIMEOUT/);
  assert.ok(Date.now() - started < 500);
});

test("completes a normal response and preserves response status and body", async () => {
  const fetch = createBoundedOidcFetch({
    timeoutMs: 100,
    resolveHost: async () => PUBLIC_ANSWERS,
    request: makeTransportRequest(),
  });
  const response = await fetch("https://id.example.test/jwks", fetchOptions);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test("caller abort destroys the active request and rejects the fetch", async () => {
  const controller = new AbortController();
  let request;
  const fetch = createBoundedOidcFetch({
    timeoutMs: 200,
    resolveHost: async () => PUBLIC_ANSWERS,
    request: makeTransportRequest({
      responseMode: "hang",
      onRequest: (activeRequest) => { request = activeRequest; },
    }),
  });
  const pending = fetch("https://id.example.test/token", { ...fetchOptions, signal: controller.signal });
  await delay(5);
  controller.abort(new Error("CALLER_ABORTED"));
  await assert.rejects(pending, /CALLER_ABORTED/);
  assert.ok(request);
});
