"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { legacyDemoDestination } = require("../.test-dist/lib/demo-routing.js");

test("legacy demo routes redirect to the explicitly synthetic workspace", () => {
  for (const route of ["patients", "reconciliation", "briefs", "evidence", "audit", "settings"]) {
    assert.equal(legacyDemoDestination(route), "/demo/workspace/" + route);
  }
});

test("legacy demo redirects forward only single allowed fixture selectors", () => {
  assert.equal(legacyDemoDestination("patients", { status: "STALE", tenantId: "real-tenant" }), "/demo/workspace/patients?status=STALE");
  assert.equal(legacyDemoDestination("reconciliation", { case: "RC-1", next: "https://example.invalid" }), "/demo/workspace/reconciliation?case=RC-1");
  assert.equal(legacyDemoDestination("briefs", { patient: ["p1", "p2"] }), "/demo/workspace/briefs");
  assert.equal(legacyDemoDestination("evidence", { patient: "p1&tenant=other" }), "/demo/workspace/evidence?patient=p1%26tenant%3Dother");
  assert.equal(legacyDemoDestination("audit", { patient: "p1" }), "/demo/workspace/audit");
});
