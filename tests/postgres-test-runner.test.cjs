"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, writeFileSync, rmSync, mkdirSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, basename } = require("node:path");
const { discoverSuites, assertNoSkippedTests, main } = require("../scripts/test-postgres.cjs");

test("PostgreSQL test discovery includes all matching suites and isolates migration verification", () => {
  const directory = mkdtempSync(join(tmpdir(), "helixis-postgres-test-discovery-"));
  try {
    for (const name of [
      "postgres-clinical-evidence.integration.test.cjs",
      "postgres-governance-audit.integration.test.cjs",
      "postgres-migration-runner.integration.test.cjs",
      "postgres-evidence-repository.test.cjs",
      "some-other.integration.test.cjs",
    ]) writeFileSync(join(directory, name), "");
    mkdirSync(join(directory, "postgres-directory.integration.test.cjs"));
    assert.deepEqual(discoverSuites(directory).map(name => basename(name)), [
      "postgres-clinical-evidence.integration.test.cjs",
      "postgres-governance-audit.integration.test.cjs",
    ]);
    assert.deepEqual(discoverSuites(directory, true).map(name => basename(name)), [
      "postgres-migration-runner.integration.test.cjs",
    ]);
    rmSync(join(directory, "postgres-migration-runner.integration.test.cjs"));
    assert.throws(() => discoverSuites(directory, true), /No PostgreSQL integration suites/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("PostgreSQL integration gate rejects absent database configuration", () => {
  assert.throws(() => main([], {}), /HELIXIS_TEST_DATABASE_URL/);
  assert.throws(() => main(["--migrations-only"], {}), /HELIXIS_TEST_DATABASE_URL/);
});

test("PostgreSQL integration gate rejects missing, skipped, zero and TODO test summaries", () => {
  const summary = (tests, skipped, todo) => "# tests " + tests + "\n# skipped " + skipped + "\n# todo " + todo + "\n";
  assert.doesNotThrow(() => assertNoSkippedTests(summary(17, 0, 0)));
  assert.throws(() => assertNoSkippedTests(summary(17, 1, 0)), /no skips/);
  assert.throws(() => assertNoSkippedTests(summary(17, 0, 1)), /no skips/);
  assert.throws(() => assertNoSkippedTests(summary(0, 0, 0)), /executed tests/);
  assert.throws(() => assertNoSkippedTests(""), /Missing or ambiguous/);
});
