// Package the unmodified Next.js production build for a Node host.
// Configuration belongs to the runtime's secret manager, never the build.
const fs = require("node:fs");
const path = require("node:path");
function prepareStandalone(root = process.cwd()) {
  const output = path.join(root, ".next", "standalone");
  const server = path.join(output, "server.js");
  if (!fs.statSync(server).isFile()) throw Error("Run npm run build first");
  fs.cpSync(path.join(root, ".next", "static"), path.join(output, ".next", "static"), {recursive:true});
  const assets = path.join(root, "public");
  if (fs.existsSync(assets)) fs.cpSync(assets, path.join(output, "public"), {recursive:true});
  return server;
}
if (require.main === module) {
  prepareStandalone();
  console.log("Standalone server and static assets prepared.");
}
module.exports = {prepareStandalone};
