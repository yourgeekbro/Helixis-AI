#!/usr/bin/env node
"use strict";
// Runtime-only gate for the Render closed beta service. No writes.
const {Client}=require("pg");
const stage=require("./staging-database.cjs");
const {webTargetFingerprint}=require("./staging-web-target.cjs");
const {assertRenderPrivate}=require("./render-private-profile.cjs");

function webConfig(env) {
  assertRenderPrivate(env);
  if(process.versions.node.split(".")[0]!=="24")throw Error("Node.js 24 LTS is required for the closed beta runtime.");
  if(env.NODE_TLS_REJECT_UNAUTHORIZED==="0"||env.PGOPTIONS||env.PGSERVICE||env.PGSERVICEFILE||env.PGSSLMODE||env.PGSSLROOTCERT)
    throw Error("TLS bypass or ambient PostgreSQL connection overrides are not allowed.");
  if(Object.keys(env).some(k=>env[k]&&(/^(HELIXIS_MIGRATION_|HELIXIS_STAGING_DBA_|HELIXIS_STAGING_OPERATOR_|HELIXIS_SYNTHETIC_OPERATOR_|HELIXIS_SAML_)/.test(k)||
    k==="HELIXIS_INTEGRATION_CONSOLE_DATABASE_URL")))throw Error("Privileged or disabled service configuration is not allowed in beta web runtime.");
  const origin=new URL(env.HELIXIS_APP_ORIGIN),issuer=new URL(env.HELIXIS_OIDC_ISSUER_URL),cb=new URL(env.HELIXIS_OIDC_REDIRECT_URI);
  if(origin.protocol!=="https:"||origin.origin!==env.HELIXIS_APP_ORIGIN||issuer.protocol!=="https:"||
     issuer.username||issuer.password||issuer.search||issuer.hash||
     cb.href!==origin.origin+"/api/auth/oidc/callback"||!env.HELIXIS_OIDC_CLIENT_ID||!env.HELIXIS_OIDC_MFA_AMR_VALUES?.trim())
    throw Error("Approved HTTPS origin, OIDC configuration and MFA policy required.");
  const key=env.HELIXIS_OIDC_TRANSACTION_ENCRYPTION_KEY||"";
  if(!/^[a-f0-9]{64}$/i.test(key)&&(!/^[A-Za-z0-9+/]{43}=$/.test(key)||Buffer.from(key,"base64").length!==32))
    throw Error("256-bit transaction encryption key required.");
  const method=env.HELIXIS_OIDC_CLIENT_AUTH_METHOD||"client_secret_basic";
  if(!["client_secret_basic","client_secret_post","none"].includes(method)||
    (method==="none"?Boolean(env.HELIXIS_OIDC_CLIENT_SECRET):!env.HELIXIS_OIDC_CLIENT_SECRET))
    throw Error("Approved OIDC client authentication required.");
  const u=new URL(env.HELIXIS_DATABASE_URL);
  if([...u.searchParams.keys()].sort().join()!=="sslmode,sslrootcert"||
    u.searchParams.get("sslmode")!=="verify-full"||u.searchParams.get("sslrootcert")!==env.HELIXIS_STAGING_DATABASE_CA_FILE)
    throw Error("Only verified TLS and the approved server CA are allowed.");
  u.search="";
  return stage.connectionConfig(u.toString(),stage.readCa(env),stage.WEB);
}
// The role-limited probe is read-only. The private fingerprint binds the DNS
// host, port, verified CA bytes and observed PostgreSQL target; it deliberately
// excludes the password. The DBA must independently compare the actual cluster.
async function planWeb(env){
  const config=webConfig(env),client=new Client(config);
  await client.connect();
  try{
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const target=await stage.identity(client,stage.WEB);
    await stage.verifyProfile(client,stage.WEB,stage.WEB_GRANTS);
    const {observed,targetSha256}=webTargetFingerprint(target,config.host,config.port,config.ssl.ca);
    if(observed!==target.confirmation+"#db="+target.databaseOid)throw Error("Observed web target differs from canonical format.");
    await client.query("COMMIT");
    return {status:"PLAN_ONLY",target:observed,targetSha256};
  }catch(error){await client.query("ROLLBACK").catch(()=>{});throw error;}
  finally{await client.end()}
}
async function checkWeb(env){
  const expected=env.HELIXIS_STAGING_WEB_TARGET_SHA256;
  if(!/^[0-9a-f]{64}$/.test(expected||""))throw Error("Explicit approved web target SHA-256 required.");
  const result=await planWeb(env);
  if(result.targetSha256!==expected)throw Error("Web target differs from the approved database target.");
}
module.exports={webConfig,planWeb,checkWeb};
if(require.main===module){
  const args=process.argv.slice(2);
  const run=async()=>{
    if(args.length===1&&args[0]==="plan")console.log(JSON.stringify(await planWeb(process.env)));
    else if(!args.length){await checkWeb(process.env);console.log("Restricted staging web runtime preflight passed.");}
    else throw Error("Unknown staging command.");
  };
  run().catch(()=>{console.error("Closed beta runtime preflight failed; service not started.");process.exitCode=1;});
}
