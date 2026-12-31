"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(process.argv[2] || ".");
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));
const entries = Object.entries(lock.packages || {})
  .filter(([packagePath, metadata]) => packagePath.startsWith("node_modules/") && metadata.dev !== true)
  .map(([packagePath, metadata]) => ({
    packagePath,
    name: packagePath.slice("node_modules/".length).split("/node_modules/").pop(),
    version: metadata.version || null,
    license: metadata.license || null,
    resolved: metadata.resolved || null,
    engines: metadata.engines || null,
    optional: metadata.optional === true,
  }))
  .sort((a, b) => a.packagePath.localeCompare(b.packagePath));

const summary = {};
for (const item of entries) {
  const label = item.license || "UNSPECIFIED";
  summary[label] = (summary[label] || 0) + 1;
}

const report = {
  generatedAt: new Date().toISOString(),
  root: packageJson.name,
  version: packageJson.version,
  lockfileVersion: lock.lockfileVersion,
  directRuntimeDependencies: packageJson.dependencies || {},
  productionLockEntries: entries.length,
  missingLicenseEntries: entries.filter((item) => !item.license).map((item) => item.packagePath),
  licenseSummary: summary,
  packages: entries,
};

process.stdout.write(JSON.stringify(report, null, 2) + "\n");
