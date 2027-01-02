#!/usr/bin/env node
"use strict";
// Deliberately separate from the loopback-only local catalogue command.
const fs=require("node:fs");
const {Client}=require("pg");
const local=require("./synthetic-catalogue.cjs");
const stage=require("./staging-database.cjs");
const {loadMigrationManifest}=require("./migrate.cjs");

function readManifest(path) {
  const file=fs.statSync(path);
  if(!file.isFile()||file.size>128*1024)throw Error("Invalid manifest.");
  const raw=fs.readFileSync(path,"utf8");
  return {manifest:local.parseManifest(raw),sha256:stage.digest(raw)};
}
async function operate(client,input,env,apply,actions) {
  const {manifest,sha256}=input;
  const {migrations}=loadMigrationManifest();
  await client.query(apply?"BEGIN":"BEGIN READ ONLY");
  try{
    await stage.lockAdmission(client,true);
    const target=await stage.identity(client,stage.OPERATOR);
    if(target.databaseName!==manifest.database)throw Error("Manifest database mismatch.");
    await stage.verifyProfile(client,stage.OPERATOR,stage.OPERATOR_GRANTS);
    const {rows:[permissions]}=await client.query(`SELECT
      has_schema_privilege(current_user,$1,'USAGE') AS usage,
      has_table_privilege(current_user,$1||'.admission','SELECT') AS readable,
      has_table_privilege(current_user,$1||'.admission','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR
      has_table_privilege(current_user,$1||'.admission','SELECT WITH GRANT OPTION') AS unsafe`,[stage.CONTROL]);
    if(!permissions.usage||!permissions.readable||permissions.unsafe)throw Error("Unsafe staging admission privilege.");
    const plan={target,manifestSha256:stage.migrationDigest(migrations)};
    const a=await stage.readAdmission(client,plan,env.HELIXIS_STAGING_ADMISSION_ID);
    const confirmation=target.confirmation+"#db="+target.databaseOid+"#cluster="+a.cluster_id;
    if(apply){
      if(env.HELIXIS_STAGING_OPERATOR_CONFIRM_TARGET!==confirmation||
         env.HELIXIS_STAGING_OPERATOR_CONFIRM_MANIFEST_SHA256!==sha256||
         env.HELIXIS_STAGING_OPERATOR_CONFIRM_APPLY!=="YES")throw Error("Explicit staging target and exact manifest digest confirmation required.");
      // All operations use the same verified login and pinned transaction.
      // The existing provisioner still enforces bounded catalogue data,
      // exact subject/scope, separate assignment/revocation, and immutable audit.
      await local.executeManifest({transaction:work=>work(client)},manifest,actions);
    }
    await client.query("COMMIT");
    return {status:apply?"COMMITTED":"PLAN_ONLY",target:confirmation,manifestSha256:sha256,
      operationCount:manifest.operations.length,admissionExpires:a.expires_at.toISOString()};
  }catch(error){await client.query("ROLLBACK");throw error}
}
async function main(args,env) {
  if(args.length!==3||!["plan","apply"].includes(args[0])||args[1]!=="--manifest")
    throw Error("Usage: npm run staging:catalogue -- plan|apply --manifest <file>");
  const input=readManifest(args[2]);
  const client=new Client(stage.connectionConfig(env.HELIXIS_STAGING_OPERATOR_DATABASE_URL,stage.readCa(env),stage.OPERATOR));
  await client.connect();
  try{
    const actions=require("../.test-dist/lib/server/clinical/postgres-synthetic-catalogue-provisioner.js");
    const result=await operate(client,input,env,args[0]==="apply",actions);
    console.log(JSON.stringify(result,null,2));
  }finally{await client.end()}
}
module.exports={readManifest,operate};
if(require.main===module)main(process.argv.slice(2),process.env).catch(()=>{
  console.error("Staging catalogue command failed; no successful commit reported. Check operator login, DBA admission, TLS and exact manifest approval.");
  process.exitCode=1;
});
