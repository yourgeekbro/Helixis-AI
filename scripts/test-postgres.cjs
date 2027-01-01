#!/usr/bin/env node
"use strict";

const { readdirSync } = require("node:fs");
const { resolve } = require("node:path");
const { spawnSync } = require("node:child_process");

const MIGRATION_SUITE = "postgres-migration-runner.integration.test.cjs";
const POSTGRES_SUITE = /^postgres-.*\.integration\.test\.cjs$/;
const ROOT = resolve(__dirname, "..");

function discoverSuites(directory, migrationsOnly = false) {
  const files = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && POSTGRES_SUITE.test(entry.name))
    .map(entry => entry.name)
    .sort();
  const selected = files.filter(name => migrationsOnly ? name === MIGRATION_SUITE : name !== MIGRATION_SUITE);
  if (selected.length === 0) {
    throw new Error("No PostgreSQL integration suites found for the requested test mode.");
  }
  return selected.map(name => resolve(directory, name));
}

function assertNoSkippedTests(output) {
  // Force TAP in the child and require its final test summary. Missing
  // summaries, skipped tests, TODOs and zero executed tests fail this gate.
  const summary = (label) => {
    const matches = [...output.matchAll(new RegExp("^# " + label + " (\\d+)\\r?$", "gm"))];
    if (matches.length !== 1) throw new Error("Missing or ambiguous PostgreSQL TAP summary: " + label);
    return Number(matches[0][1]);
  };
  if (summary("tests") === 0 || summary("skipped") !== 0 || summary("todo") !== 0) {
    throw new Error("PostgreSQL integration gate requires executed tests with no skips or TODOs.");
  }
}

function main(args = process.argv.slice(2), env = process.env) {
  if (args.length > 1 || (args.length === 1 && args[0] !== "--migrations-only")) {
    throw new Error("Usage: node scripts/test-postgres.cjs [--migrations-only]");
  }
  if (!env.HELIXIS_TEST_DATABASE_URL?.trim()) {
    throw new Error("HELIXIS_TEST_DATABASE_URL must point to a disposable test database. Refusing to skip PostgreSQL tests.");
  }
  const suites = discoverSuites(resolve(ROOT, "tests"), args[0] === "--migrations-only");
  console.log("Running " + suites.length + " PostgreSQL integration suite(s) serially.");
  const result = spawnSync(process.execPath, [
    "--test", "--test-concurrency=1", "--test-reporter=tap", ...suites,
  ], { cwd: ROOT, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("PostgreSQL integration test process failed.");
  assertNoSkippedTests(result.stdout || "");
}

module.exports = { discoverSuites, assertNoSkippedTests, main };

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "PostgreSQL integration test runner failed.");
    process.exitCode = 1;
  }
}
