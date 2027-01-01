#!/usr/bin/env node
"use strict";
// Standalone, deliberately local/disposable operator entry point. Never a web
// handler. The operator reads and confirms the exact explicit manifest.
const fs=require("node:fs");
const {Client}=require("pg");
const base=["action","tenantId","facilityId","subjectRef","caseCode","operatorRef"];
const mode="ISOLATED_SYNTHETIC_DATABASE";

function parseManifest(raw) {
  const manifest=JSON.parse(raw);
  if (!manifest||Object.getPrototypeOf(manifest)!==Object.prototype||
      Object.keys(manifest).sort().join()!=="confirmation,database,operations"||
      manifest.confirmation!==mode||typeof manifest.database!=="string"||
      !/^helixis_synthetic_[a-z0-9_]{1,40}$/.test(manifest.database)||
      !Array.isArray(manifest.operations)||!manifest.operations.length||manifest.operations.length>90)
    throw Error("An explicit isolated synthetic database manifest with 1–90 operations is required.");
  for(const item of manifest.operations) {
    if(!item||Object.getPrototypeOf(item)!==Object.prototype)throw Error("Invalid operation.");
    const fields=item.action==="PUBLISH"?base:item.action==="ASSIGN"?[...base,"membershipId","expiresAt"]:
      item.action==="REVOKE"?[...base,"membershipId"]:null;
    if(!fields||Object.keys(item).sort().join()!==[...fields].sort().join()||
        fields.some(field=>typeof item[field]!=="string"||!item[field].length))
      throw Error("Operation must include only its explicit synthetic fields.");
  }
  return manifest;
}

function validateTarget(connectionString,database) {
  let target;
  try {target=new URL(connectionString)}catch{throw Error("Synthetic operator database URL is required.");}
  // Only local disposable database names and ordinary credentials. In particular
  // reject connection-string parameters that can override the target or user.
  if(!["postgres:","postgresql:"].includes(target.protocol)||!["127.0.0.1","localhost","[::1]"].includes(target.hostname)||
      target.pathname!=="/"+database||target.search||target.hash||!target.username||!target.password)
    throw Error("Database URL must address the exact manifest's disposable loopback database.");
  return target.toString();
}

async function executeManifest(db,manifest,actions) {
  return db.transaction(async tx=>{
    const pinned={query:(sql,params)=>tx.query(sql,params),transaction:work=>work(tx)};
    const results=[];
    for(const {action,...item} of manifest.operations) {
      const fn=action==="PUBLISH"?actions.provisionSyntheticCatalogueCase:
        action==="ASSIGN"?actions.assignSyntheticCatalogueCase:actions.revokeSyntheticCatalogueCase;
      results.push({action,caseCode:item.caseCode,subjectRef:item.subjectRef,
        result:await fn(pinned,{...item,confirmation:manifest.confirmation})});
    }
    return results;
  });
}

async function main(args,env) {
  if(args.length!==2||args[0]!=="--manifest")throw Error("Usage: npm run synthetic:catalogue -- --manifest <file.json>");
  const file=fs.statSync(args[1]);
  if(!file.isFile()||file.size>128*1024)throw Error("Invalid or oversized manifest.");
  const manifest=parseManifest(fs.readFileSync(args[1],"utf8"));
  const connectionString=validateTarget(env.HELIXIS_SYNTHETIC_OPERATOR_DATABASE_URL,manifest.database);
  const actions=require("../.test-dist/lib/server/clinical/postgres-synthetic-catalogue-provisioner.js");
  const client=new Client({connectionString});
  await client.connect();
  try{
    const check=await client.query(`SELECT current_database() AS database,rolsuper,rolcreaterole,rolcreatedb,rolbypassrls,
      EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
        WHERE n.nspname='public' AND c.relname IN ('helixis_synthetic_clinical_subjects','helixis_synthetic_catalogue_publications',
          'helixis_synthetic_catalogue_proof_links','helixis_synthetic_catalogue_grant_events','helixis_synthetic_clinical_subject_grants')
          AND c.relowner IN (SELECT oid FROM pg_roles WHERE pg_has_role(current_user,oid,'MEMBER'))) AS owns
      FROM pg_roles WHERE rolname=current_user`);
    const row=check.rows[0];
    if(check.rows.length!==1 || row.database!==manifest.database||row.rolsuper||row.rolcreaterole||
       row.rolcreatedb||row.rolbypassrls||row.owns)throw Error("A separately provisioned non-owner synthetic operator role is required.");
    const db={query:(sql,params)=>client.query(sql,params),transaction:async work=>{
      await client.query("BEGIN");
      try{const value=await work(client);await client.query("COMMIT");return value}
      catch(error){await client.query("ROLLBACK");throw error}
    }};
    const results=await executeManifest(db,manifest,actions);
    console.log(JSON.stringify({status:"COMMITTED",database:manifest.database,results},null,2));
  }finally{await client.end()}
}
module.exports={parseManifest,validateTarget,executeManifest};
if(require.main===module)main(process.argv.slice(2),process.env).catch(()=>{
  // Do not echo credentials, clinical data, or raw database error details.
  console.error("Synthetic catalogue operation failed; transaction not reported committed. Check isolated operator configuration and manifest.");
  process.exitCode=1;
});
