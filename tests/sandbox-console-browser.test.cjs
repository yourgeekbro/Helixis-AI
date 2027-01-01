const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {spawn, spawnSync} = require("node:child_process");
const {setTimeout: delay} = require("node:timers/promises");

async function until(check) {
  for (let i = 0; i < 100; i++) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw Error("Timed out waiting for " + check);
}

// Keep fixture modules outside the application and its production build.
function fixture(dir, origin) {
  function write(file, source) {
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), {recursive:true});
    fs.writeFileSync(target, source);
  }
  for (const file of [
    "app/integrations/[tenantId]/page.tsx",
    "app/integrations/[tenantId]/console.module.css",
    "components/integration/sandbox-control.tsx",
    "app/api/integrations/[tenantId]/sandbox/route.ts",
    "lib/server/auth/bounded-json.ts"
  ]) write(file, fs.readFileSync(file));
  write("app/layout.tsx", "export default function Layout({children}) {return <html lang='en'><body>{children}</body></html>}");
  const auth = (name, code) => write("lib/server/auth/"+name+".ts", code);
  auth("require-current-session", "export const HELIXIS_SESSION_COOKIE='__Host-helixis_session', requireCurrentSession=async()=>({})");
  auth("session-security", "export const requireWebSession=async()=>({ok:true,session:{}})");
  auth("postgres-auth-runtime", "export const getPostgresAuthRepository=()=>({}), getIntegrationConsoleDatabase=()=>({})");
  auth("postgres-authorization-runtime", "export const getPostgresOrganizationAccessRepository=()=>({})");
  auth("oidc-runtime-config", "export const loadOidcInfrastructureConfiguration=()=>({appOrigin:"+JSON.stringify(origin)+"})");
  write("lib/server/integration/sandbox-console.ts", `
    import fs from "node:fs";
    const stateFile = ${JSON.stringify(path.join(dir,"state.json"))};
    export async function sandboxConsole(session,cookie,tenant,facility,deps,command) {
      if(tenant!=="demo" || !["manager","reader","revoked"].includes(facility)) return {status:"DENIED"};
      const {state,version}=JSON.parse(fs.readFileSync(stateFile,"utf8"));
      if(command){
        if(facility!=="manager") return {status:"DENIED"};
        if(command.version!==version) return {status:"CONFLICT"};
        if(command.registrationId!=="fixture-1" || !command.requestId ||
           command.action!==(state==="ACTIVE"?"SUSPEND":"RESUME")) return {status:"INVALID"};
        fs.writeFileSync(stateFile,JSON.stringify({state:state==="ACTIVE"?"SUSPENDED":"ACTIVE",version:version+1}));
        return {status:"UPDATED"};
      }
      return {status:"OK",rows:[{registration_id:"fixture-1",state,version,updated_at:new Date(0),
        can_manage:facility!=="reader",authorized:facility!=="revoked",can_sync:true,
        can_audit:facility==="manager",activity:[{event:"IMPORT_COMMITTED",receipt:"receipt-1",at:new Date(0)}]}]};
    }
  `);
  write("state.json",JSON.stringify({state:"ACTIVE",version:2}));
}

test("Chrome exercises sandbox controls and receipt visibility", {
  skip: !process.env.GITHUB_ACTIONS && !process.env.HELIXIS_BROWSER_TEST && "Set HELIXIS_BROWSER_TEST=1 with Chrome and ChromeDriver installed",
  timeout: 120000
}, async t => {
  const dir=fs.mkdtempSync(path.resolve(".console-browser-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const origin="http://127.0.0.1:39471";
  fixture(dir,origin);
  function start(bin,args) {
    const child=spawn(bin,args,{stdio:"inherit",detached:true,env:{...process.env,NODE_ENV:"development",NEXT_TELEMETRY_DISABLED:"1"}});
    t.after(()=>{try{if(child.pid) process.kill(-child.pid,"SIGTERM");}catch{}});
  }
  assert.equal(spawnSync("chromedriver",["--version"]).status,0,"ChromeDriver required");
  start("chromedriver",["--port=39472"]);
  start(process.execPath,[require.resolve("next/dist/bin/next"),"dev",dir,"-H","127.0.0.1","-p","39471"]);
  const driver="http://127.0.0.1:39472";
  async function request(url,body,method=body?"POST":"GET"){
    const response=await fetch(driver+url,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    const {value}=await response.json();
    if(!response.ok) throw Error(value.message);
    return value;
  }
  await until(()=>request("/status").catch(()=>false));
  const {sessionId}=await request("/session",{capabilities:{alwaysMatch:{browserName:"chrome",
    "goog:chromeOptions":{args:["--headless=new","--disable-dev-shm-usage"]}}}});
  const call=(url,body,method)=>request("/session/"+sessionId+url,body,method);
  t.after(()=>call("",undefined,"DELETE").catch(()=>{}));
  const run=script=>call("/execute/sync",{script:"return "+script,args:[]});
  const open=facility=>call("/url",{url:origin+"/integrations/demo?facilityId="+facility});
  const text=()=>run("document.body.innerText");
  const buttons=()=>run("document.querySelectorAll('article button').length");
  const click=()=>run("document.querySelector('article button').click()");
  await until(()=>fetch(origin+"/integrations/demo?facilityId=reader").then(r=>r.ok).catch(()=>false));
  await open("reader");
  assert.match(await text(),/IMPORT COMMITTED/);
  assert.equal(await buttons(),0);
  assert.equal(await run("document.querySelector('details')"),null);
  await open("denied");
  assert.match(await text(),/Open an assigned facility/);
  assert.equal(await run("document.querySelector('article')"),null);
  await open("manager");
  await run("document.querySelector('summary').click()");
  assert.match(await text(),/receipt-1/);
  await run("window.prompts=[];");
  await run("(window.confirm=msg=>{window.prompts.push(msg);return false},true)");
  await until(async()=>{await click();return run("window.prompts.length>0")});
  assert.deepEqual(await run("window.prompts"),["Suspend sandbox registration fixture-1?"]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,"state.json"))).version,2);
  await run("(window.confirm=()=>true,true)");
  await click();
  await until(async()=> (await text()).includes("Resume registration"));
  assert.match(await text(),/Version 3 of the registration/);
  await open("revoked");
  assert.match(await text(),/No current matching authorization/);
  assert.equal(await buttons(),0);
  await open("manager");
  await run("(window.confirm=()=>true,true)");
  await run("(window.resuming=false,window.confirm=()=>{window.resuming=true;return true},true)");
  await until(async()=>{await click();return run("window.resuming")});
  await until(async()=> (await text()).includes("Suspend registration"));
  assert.match(await text(),/Version 4 of the registration/);
});
