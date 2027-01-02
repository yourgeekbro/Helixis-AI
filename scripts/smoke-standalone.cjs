// Verify the actual shipping build on loopback with no database or IdP
// configuration. This is a packaging/fail-closed smoke test, not deployment.
const {once} = require("node:events");
const {spawn} = require("node:child_process");
const net = require("node:net");
const assert = require("node:assert/strict");
const {setTimeout:delay} = require("node:timers/promises");
const {prepareStandalone} = require("./prepare-standalone.cjs");

async function smoke() {
  const server = prepareStandalone();
  const socket = net.createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise((resolve,reject)=>socket.close(error=>error?reject(error):resolve()));
  const origin = "http://127.0.0.1:" + port;
  const child = spawn(process.execPath, [server], {
    env:{PATH:process.env.PATH, HOME:process.env.HOME, NODE_ENV:"production",
      NEXT_TELEMETRY_DISABLED:"1", HOSTNAME:"127.0.0.1", PORT:String(port)}, stdio:"inherit"
  });
  const closed = once(child,"close");
  const get = route => fetch(origin+route,{redirect:"manual",signal:AbortSignal.timeout(5000)});
  try {
    let home;
    for (let i=0;i<60;i++) {
      if (child.exitCode!==null) throw Error("Standalone server stopped");
      home = await get("/").catch(()=>null);
      if (home?.ok) break;
      await delay(200);
    }
    assert.ok(home?.ok,"Standalone home must load");
    const html = await home.text();
    assert.match(html,/Helixis|helixis/);
    const css = html.match(/href="(\/_next\/static\/[^"<>]+\.css)"/)?.[1];
    assert.ok(css,"Expected packaged static stylesheet");
    assert.equal((await get(css)).status,200);
    for (const route of ["/dashboard","/organization-onboarding","/clinical/synthetic-smoke?facilityId=fixture"]) {
      const denied=await get(route);
      const location=denied.headers.get("location");
      assert.ok(location && new URL(location,origin).pathname==="/sign-in",
        "Unauthenticated route must redirect: "+route);
    }
    const signin=await get("/sign-in");
    assert.equal(signin.status,200);
    assert.doesNotMatch(await signin.text(),/href="\/api\/auth\/oidc\/start"/);
    console.log("Actual production package served the application and CSS; protected routes failed closed.");
  } finally {
    child.kill("SIGTERM");
    // Force termination if graceful shutdown hangs. No service remains listening.
    const timer=setTimeout(()=>child.kill("SIGKILL"),5000);
    try {await closed;} finally {clearTimeout(timer);}
  }
}
smoke().catch(error=>{console.error(error);process.exitCode=1});
