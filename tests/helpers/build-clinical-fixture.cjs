// Build only in a new, private directory. Never change the checked-out app,
// its .next output, or the production resolver. No dotenv files are copied.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");

module.exports = function buildFixture(parent) {
  const root = fs.mkdtempSync(path.join(parent, "app-"));
  for (const name of ["app","components","lib","next.config.ts","tsconfig.json",
    "next-env.d.ts",".eslintrc.json","package.json","package-lock.json","metadata.json","public"]) {
    if (fs.existsSync(name)) fs.cpSync(name, path.join(root,name), {recursive:true});
  }
  execFileSync("cp", ["-a", "node_modules", root]);
  const provider = path.join(root, "lib/server/auth/oidc-provider.ts");
  const source = fs.readFileSync(provider,"utf8");
  const seam = "const boundedOidcFetch = createBoundedOidcFetch();";
  assert.equal(source.split(seam).length, 2, "Review changes to the OIDC transport before testing");
  fs.writeFileSync(provider, source.replace(seam, `
    const boundedOidcFetch = createBoundedOidcFetch({
      resolveHost: async host => {
        if (host !== "idp.test") throw Error("Synthetic issuer only");
        return [{address:"127.0.0.1",family:4}];
      }
    });`));
  execFileSync(process.execPath, ["node_modules/next/dist/bin/next","build"], {
    cwd:root, stdio:"inherit", timeout:240000,
    env:{PATH:process.env.PATH, HOME:parent, NEXT_TELEMETRY_DISABLED:"1", NODE_ENV:"production"}
  });
  const output = path.join(root, ".next/standalone");
  fs.cpSync(path.join(root,".next/static"),path.join(output,".next/static"),{recursive:true});
  if(fs.existsSync(path.join(root,"public"))) {
    fs.cpSync(path.join(root,"public"),path.join(output,"public"),{recursive:true});
  }
  return path.join(output,"server.js");
};
