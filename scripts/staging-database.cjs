#!/usr/bin/env node
"use strict";
// Dedicated, synthetic-only PostgreSQL 16 deployment path. No auto-migration,
// credentials, or admission grants are attached to the web service.
const fs=require("node:fs");
const {createHash}=require("node:crypto");
const {Client}=require("pg");
const migrate=require("./migrate.cjs");
const {webRoute,webTargetFingerprint}=require("./staging-web-target.cjs");
const WEB="helixis_beta_web", OPERATOR="helixis_beta_catalogue_operator";
const CONTROL="helixis_beta_staging_control";
const LOCK="helixis:beta:staging-admission:v1";
const dbName=/^helixis_synthetic_beta_[a-z0-9_]{1,24}$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const quote=s=>'"'+s.replaceAll('"','""')+'"';
const required=(predicate,message)=>{if(!predicate)throw Error(message);};
const digest=value=>createHash("sha256").update(value).digest("hex");
const migrationDigest=migrations=>digest(JSON.stringify(migrations.map(m=>[m.id,m.sequence,m.checksum])));
const WEB_GRANTS=[
  "USAGE ON SCHEMA public",
  "SELECT,INSERT,DELETE ON helixis_oidc_authorization_transactions",
  "SELECT,INSERT,UPDATE ON helixis_web_sessions",
  "SELECT,INSERT,UPDATE ON helixis_beta_mutation_limits",
  "SELECT,INSERT ON helixis_beta_onboarding_keys",
  "SELECT,INSERT ON helixis_organizations,helixis_organization_memberships,helixis_organization_roles,helixis_membership_roles,helixis_organization_access_events",
  "SELECT ON helixis_membership_facilities,helixis_organization_facilities",
  "INSERT ON helixis_platform_organization_review_queue",
  "SELECT ON helixis_oidc_provider_registrations",
  "EXECUTE ON FUNCTION public.helixis_list_session_organizations(uuid,text)",
  "SELECT ON helixis_synthetic_clinical_subjects,helixis_synthetic_clinical_subject_grants,helixis_synthetic_evidence_publications,helixis_synthetic_import_publications,helixis_synthetic_catalogue_publications",
  "SELECT,INSERT ON helixis_synthetic_review_events,helixis_synthetic_catalogue_review_events",
  "DELETE ON helixis_membership_roles",
  "UPDATE(status,version,updated_at) ON helixis_oidc_provider_registrations",
  "SELECT ON helixis_oidc_provider_registration_events",
  "UPDATE(updated_at) ON helixis_organization_memberships",
  "SELECT ON helixis_platform_operators",
  "SELECT,DELETE ON helixis_platform_organization_review_queue",
  "SELECT,INSERT ON helixis_platform_organization_review_events",
  "UPDATE(status,review_decision,review_reason,reviewed_at,reviewed_by_issuer,reviewed_by_subject,updated_at) ON helixis_organizations",
  "INSERT ON helixis_organization_facilities,helixis_membership_facilities",
  "UPDATE(status) ON helixis_organization_facilities,helixis_organization_roles",
  "SELECT,INSERT ON helixis_organization_invitations,helixis_invitation_roles,helixis_invitation_facilities",
  "UPDATE(status,accepted_at,accepted_issuer,accepted_subject) ON helixis_organization_invitations"
];
const OPERATOR_GRANTS=[
  "USAGE ON SCHEMA public",
  "SELECT,INSERT,UPDATE ON helixis_synthetic_clinical_subjects,helixis_synthetic_clinical_subject_grants",
  "SELECT ON helixis_organizations,helixis_organization_facilities,helixis_organization_memberships,helixis_membership_roles,helixis_organization_roles,helixis_membership_facilities",
  "SELECT,INSERT ON helixis_evidence_sources,helixis_medication_assertions,helixis_evidence_coverage,helixis_claim_proofs,helixis_claim_proof_assertions,helixis_synthetic_evidence_publications,helixis_synthetic_catalogue_publications,helixis_synthetic_catalogue_proof_links,helixis_synthetic_catalogue_grant_events"
];

// Use explicit pg fields so connection strings cannot override TLS or target
// via query parameters. The approved CA must match the server hostname.
function connectionConfig(raw,ca,expectedRole) {
  let u;
  try{u=new URL(raw)}catch{throw Error("Explicit staging PostgreSQL URL required.");}
  const database=u.pathname.slice(1),user=decodeURIComponent(u.username),password=decodeURIComponent(u.password);
  required(["postgres:","postgresql:"].includes(u.protocol)&&u.hostname&&!u.search&&!u.hash&&
    dbName.test(database)&&/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(user)&&password&&
    (!expectedRole||user===expectedRole),"Invalid dedicated staging database URL or role.");
  required(typeof ca==="string"&&ca.includes("-----BEGIN CERTIFICATE-----")&&ca.length<=65536,"Approved TLS CA required.");
  return {host:u.hostname.replace(/^\[|\]$/g,""),port:Number(u.port||5432),database,user,password,
    ssl:{ca,rejectUnauthorized:true},connectionTimeoutMillis:5000,options:"-c search_path=public"};
}
function readCa(env) {
  const file=env.HELIXIS_STAGING_DATABASE_CA_FILE;
  required(file&&fs.statSync(file).isFile()&&fs.statSync(file).size<=65536,"A private CA file is required.");
  return fs.readFileSync(file,"utf8");
}
async function identity(client,expectedRole) {
  const target=await migrate.getConnectionTarget(client);
  const {rows:[r]}=await client.query(`SELECT session_user AS session_role,current_user AS role,
    (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS database_oid,
    current_setting('server_version_num')::int AS version,
    (SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS tls,
    (SELECT count(*)::int FROM pg_database WHERE NOT datistemplate AND datname NOT IN ('postgres',current_database())) AS other_databases`);
  required(dbName.test(target.databaseName)&&r.role===r.session_role&&(!expectedRole||r.role===expectedRole),
    "Dedicated synthetic database and exact session login required.");
  required(r.version>=160000&&r.version<170000,"PostgreSQL 16 is required; observed server version number "+r.version+".");
  required(r.tls===true,"TLS session required.");
  required(!target.isStandby,"Primary server required.");
  required(r.other_databases===0,"Dedicated cluster must have no other application databases.");
  return {...target,databaseOid:r.database_oid};
}
async function dbaPlan(client,migrations) {
  const target=await identity(client);
  required(target.isSuperuser,"The original migration chain requires a true DBA superuser; managed admin roles are not sufficient.");
  const {rows:[r]}=await client.query("SELECT system_identifier::text AS cluster_id FROM pg_control_system()");
  const status=await migrate.getMigrationStatus(client,migrations);
  if(!status.history.length){
    const {rows:[x]}=await client.query(`SELECT EXISTS(SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S'))
      OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public')
      OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('helixis_platform_operator_executor',
        'helixis_platform_operator_recovery_executor','helixis_platform_governance_executor','helixis_organization_directory_executor'))
      OR EXISTS(SELECT 1 FROM pg_namespace WHERE nspname=$1) AS occupied`,[CONTROL]);
    required(!x.occupied,"Unledgered objects or shared executor roles found; use a dedicated empty cluster/database.");
  }
  return {target,clusterId:r.cluster_id,manifestSha256:migrationDigest(migrations),
    confirmation:target.confirmation+"#db="+target.databaseOid+"#cluster="+r.cluster_id,
    applied:status.appliedCount,pending:status.pendingCount};
}
async function restrictedRole(client,role) {
  const {rows}=await client.query(`SELECT rolcanlogin,rolsuper,rolcreaterole,rolcreatedb,rolinherit,rolreplication,rolbypassrls,rolconfig,
    EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=r.oid OR member=r.oid) AS membership,
    EXISTS(SELECT 1 FROM pg_db_role_setting WHERE setrole=r.oid) AS settings,
    EXISTS(SELECT 1 FROM pg_class WHERE relowner=r.oid) OR
    EXISTS(SELECT 1 FROM pg_proc WHERE proowner=r.oid) OR
    EXISTS(SELECT 1 FROM pg_namespace WHERE nspowner=r.oid) OR
    EXISTS(SELECT 1 FROM pg_database WHERE datdba=r.oid) AS owns,
    has_database_privilege(r.oid,current_database(),'CREATE') OR
    EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'
      AND has_schema_privilege(r.oid,n.oid,'CREATE')) AS can_create
    FROM pg_roles r WHERE rolname=$1`,[role]);
  const r=rows[0];
  required(rows.length===1&&r.rolcanlogin&&!r.rolsuper&&!r.rolcreaterole&&!r.rolcreatedb&&!r.rolinherit&&
    !r.rolreplication&&!r.rolbypassrls&&!r.rolconfig&&!r.membership&&!r.settings&&!r.owns&&!r.can_create,
    "Role must be an independently provisioned, restricted LOGIN with no ownership, role memberships or CREATE privileges: "+role);
}

// Normalize the static, browser-tested grants into expected table/column
// privileges. All other public application table privileges fail verification.
function expectedPrivileges(grants) {
  const tables={},columns={};
  for(const statement of grants){
    if(statement.startsWith("USAGE")||statement.startsWith("EXECUTE"))continue;
    const [priv,targets]=statement.split(" ON ");
    for(const table of targets.split(",")){
      const column=priv.match(/^UPDATE\((.*)\)$/);
      if(column)columns[table]=column[1].split(",");
      else tables[table]=[...new Set([...(tables[table]||[]),...priv.split(",")])];
    }
  }
  return {tables,columns};
}
async function verifyProfile(client,role,grants) {
  await restrictedRole(client,role);
  const expected=expectedPrivileges(grants);
  const {rows}=await client.query(`SELECT c.relname,p.privilege,
    has_table_privilege($1,c.oid,p.privilege) AS allowed,
    has_table_privilege($1,c.oid,p.privilege||' WITH GRANT OPTION') AS grantable
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p(privilege)
    WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')`,[role]);
  required(Object.keys(expected.tables).every(t=>rows.some(r=>r.relname===t)),"Expected application table missing.");
  for(const r of rows)required(!r.grantable&&r.allowed===Boolean(expected.tables[r.relname]?.includes(r.privilege)),
    "Unexpected or missing table privilege: "+role+" "+r.relname+" "+r.privilege);
  const cols=await client.query(`SELECT c.relname,a.attname,p.privilege,
    has_column_privilege($1,c.oid,a.attnum,p.privilege) AS allowed,
    has_column_privilege($1,c.oid,a.attnum,p.privilege||' WITH GRANT OPTION') AS grantable
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON c.oid=a.attrelid AND a.attnum>0 AND NOT a.attisdropped
    CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p(privilege)
    WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')`,[role]);
  for(const r of cols.rows)required(!r.grantable&&r.allowed===Boolean(expected.tables[r.relname]?.includes(r.privilege)||
    (r.privilege==="UPDATE"&&expected.columns[r.relname]?.includes(r.attname))),
    "Unexpected or missing column privilege: "+role+" "+r.relname+"."+r.attname+" "+r.privilege);
  const functions=await client.query(`SELECT p.oid=to_regprocedure('public.helixis_list_session_organizations(uuid,text)') AS directory,
      has_function_privilege($1,p.oid,'EXECUTE') AS allowed,
      has_function_privilege($1,p.oid,'EXECUTE WITH GRANT OPTION') AS grantable
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prosecdef`,[role]);
  required(functions.rows.some(r=>r.directory),"Session directory function missing.");
  for(const r of functions.rows)required(!r.grantable&&r.allowed===(r.directory&&role===WEB),"Unexpected SECURITY DEFINER privilege.");
}
async function grantProfiles(client) {
  for(const [role,grants] of [[WEB,WEB_GRANTS],[OPERATOR,OPERATOR_GRANTS]]){
    await restrictedRole(client,role);
    for(const statement of grants){
      // All SQL is fixed source-controlled text and role names are constants.
      await client.query("GRANT "+statement+" TO "+quote(role));
    }
    await verifyProfile(client,role,grants);
  }
}
function admissionInput(env) {
  const id=env.HELIXIS_STAGING_ADMISSION_ID,expires=env.HELIXIS_STAGING_ADMISSION_EXPIRES_AT,ref=env.HELIXIS_STAGING_CHANGE_REF;
  required(uuid.test(id||"")&&typeof expires==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(expires)&&
    Number.isFinite(Date.parse(expires))&&Date.parse(expires)>Date.now()&&Date.parse(expires)<=Date.now()+30*86400000&&
    /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(ref||""),"Explicit unexpired (maximum 30 days) synthetic admission and approval reference required.");
  return {id,expires:new Date(expires).toISOString(),ref};
}
async function lockAdmission(client,shared=false) {
  await client.query("SELECT pg_advisory_xact_lock"+(shared?"_shared":"")+"(hashtextextended($1,0))",[LOCK]);
}
async function verifyAdmissionPrivileges(client) {
  const {rows:[op]}=await client.query(`SELECT has_schema_privilege($1,$2,'USAGE') AS usage,
    has_table_privilege($1,$2||'.admission','SELECT') AS readable,
    has_table_privilege($1,$2||'.admission','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR
    has_table_privilege($1,$2||'.admission','SELECT WITH GRANT OPTION') OR
    has_any_column_privilege($1,$2||'.admission','INSERT,UPDATE,REFERENCES,SELECT WITH GRANT OPTION') AS unsafe
    `,[OPERATOR,CONTROL]);
  required(op.usage&&op.readable&&!op.unsafe,"Operator must have read-only admission access.");
  const {rows:[web]}=await client.query(`SELECT has_schema_privilege($1,$2,'USAGE') OR
    has_table_privilege($1,$2||'.admission','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR
    has_any_column_privilege($1,$2||'.admission','SELECT,INSERT,UPDATE,REFERENCES') AS access`,[WEB,CONTROL]);
  required(!web.access,"Web runtime must not access staging admission.");
}
async function readAdmission(client,plan,id) {
  const {rows}=await client.query(`SELECT a.*,a.expires_at>clock_timestamp() AS unexpired,
    owner.rolsuper AS dba_owned FROM ${CONTROL}.admission a
    JOIN pg_class c ON c.oid=to_regclass('${CONTROL}.admission')
    JOIN pg_roles owner ON owner.oid=c.relowner WHERE a.singleton`);
  const a=rows[0];
  required(rows.length===1&&a.dba_owned&&a.active&&a.unexpired&&a.admission_id===id&&
    a.database_name===plan.target.databaseName&&a.database_oid===plan.target.databaseOid&&
    a.manifest_sha256===plan.manifestSha256&&(!plan.clusterId||a.cluster_id===plan.clusterId),
    "No matching active DBA-issued admission for this database and migration manifest.");
  return a;
}
async function prepare(client,migrations,env) {
  const plan=await dbaPlan(client,migrations);
  const admission=admissionInput(env);
  required(plan.confirmation===env.HELIXIS_STAGING_CONFIRM_TARGET&&env.HELIXIS_STAGING_CONFIRM_APPLY==="YES",
    "Explicit staging target confirmation and YES required.");
  // Reject incorrect runtime/operator identities before running any migrations.
  await restrictedRole(client,WEB);await restrictedRole(client,OPERATOR);
  await migrate.applyMigrations(client,{migrations,confirmationTarget:plan.target.confirmation,confirmationApply:"YES"});
  await migrate.verifyDatabaseSchema(client,migrations);
  await client.query("BEGIN");
  try{
    await lockAdmission(client);
    // Existing roles must meet the reviewed effective grant profile; extra
    // privileges cause rollback, never silent privilege adoption.
    await grantProfiles(client);
    await client.query("CREATE SCHEMA IF NOT EXISTS "+CONTROL);
    await client.query("REVOKE ALL ON SCHEMA "+CONTROL+" FROM PUBLIC");
    await client.query(`CREATE TABLE IF NOT EXISTS ${CONTROL}.admission (
      singleton boolean PRIMARY KEY CHECK(singleton),admission_id uuid NOT NULL,database_name text NOT NULL,
      database_oid text NOT NULL,cluster_id text NOT NULL,manifest_sha256 text NOT NULL,
      expires_at timestamptz NOT NULL,change_ref text NOT NULL,active boolean NOT NULL CHECK(active IN (true,false)))`);
    await client.query("REVOKE ALL ON "+CONTROL+".admission FROM PUBLIC");
    await client.query("GRANT USAGE ON SCHEMA "+CONTROL+" TO "+OPERATOR);
    await client.query("GRANT SELECT ON "+CONTROL+".admission TO "+OPERATOR);
    await client.query(`INSERT INTO ${CONTROL}.admission(singleton,admission_id,database_name,database_oid,cluster_id,manifest_sha256,expires_at,change_ref,active)
      VALUES(true,$1,$2,$3,$4,$5,$6,$7,true) ON CONFLICT(singleton) DO NOTHING`,
      [admission.id,plan.target.databaseName,plan.target.databaseOid,plan.clusterId,plan.manifestSha256,admission.expires,admission.ref]);
    const a=await readAdmission(client,plan,admission.id);
    required(a.expires_at.toISOString()===admission.expires&&a.change_ref===admission.ref,
      "Existing admission differs; independent DBA review is required.");
    await verifyAdmissionPrivileges(client);
    await client.query("COMMIT");
    return {status:"PREPARED",target:plan.confirmation,manifestSha256:plan.manifestSha256,admissionExpires:admission.expires};
  }catch(error){await client.query("ROLLBACK");throw error}
}
// Compute the expected *web* fingerprint from an independently observed
// DBA target after completed migrations/admission. This never connects to
// the proposed Render hostname or uses the restricted web credentials.
// It does not attest that the proposed private route exists or will work.
async function planWebTarget(client,migrations,env){
  const host=env.HELIXIS_STAGING_DBA_WEB_ROUTE_HOST;
  const port=env.HELIXIS_STAGING_DBA_WEB_ROUTE_PORT;
  const ca=readCa({HELIXIS_STAGING_DATABASE_CA_FILE:env.HELIXIS_STAGING_DBA_WEB_ROUTE_CA_FILE});
  webRoute(host,port,ca); // reject malformed/unapproved-looking inputs before queries
  required(uuid.test(env.HELIXIS_STAGING_ADMISSION_ID||""),"Explicit DBA admission ID required.");
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try{
    await lockAdmission(client,true);
    const plan=await dbaPlan(client,migrations);
    required(plan.pending===0&&plan.confirmation===env.HELIXIS_STAGING_CONFIRM_TARGET,
      "Completed migrations and exact independently reviewed DBA target confirmation required.");
    await migrate.verifyDatabaseSchema(client,migrations);
    await verifyProfile(client,WEB,WEB_GRANTS);
    await verifyProfile(client,OPERATOR,OPERATOR_GRANTS);
    await verifyAdmissionPrivileges(client);
    await readAdmission(client,plan,env.HELIXIS_STAGING_ADMISSION_ID);
    const {targetSha256}=webTargetFingerprint(plan.target,host,port,ca);
    await client.query("COMMIT");
    return {status:"WEB_TARGET_PLAN_ONLY",targetSha256,privateConnectivity:"NOT_VERIFIED",deploymentDecision:"NOT_AUTHORIZED"};
  }catch(error){await client.query("ROLLBACK").catch(()=>{});throw error;}
}
async function main(args,env) {
  required(args.length===1&&["plan","prepare","web-target-plan"].includes(args[0]),"Usage: npm run staging:database -- plan|prepare|web-target-plan");
  const {migrations}=migrate.loadMigrationManifest();
  const client=new Client(connectionConfig(env.HELIXIS_STAGING_DBA_DATABASE_URL,readCa(env)));
  await client.connect();
  try{
    const result=args[0]==="plan"?await dbaPlan(client,migrations):args[0]==="web-target-plan"?await planWebTarget(client,migrations,env):await prepare(client,migrations,env);
    // No URL, credential, clinical data or SQL error detail.
    console.log(JSON.stringify(args[0]==="plan"?{status:"PLAN_ONLY",target:result.confirmation,
      manifestSha256:result.manifestSha256,applied:result.applied,pending:result.pending}:result,null,2));
  }finally{await client.end()}
}
module.exports={WEB,OPERATOR,CONTROL,LOCK,WEB_GRANTS,OPERATOR_GRANTS,connectionConfig,readCa,identity,
  dbaPlan,restrictedRole,verifyProfile,grantProfiles,admissionInput,readAdmission,verifyAdmissionPrivileges,lockAdmission,migrationDigest,digest,prepare,planWebTarget};
if(require.main===module)main(process.argv.slice(2),process.env).catch(error=>{
  // Do not print raw PostgreSQL errors or credentials.
  console.error("Staging database command failed. Verify approved target, TLS, role/schema integrity and exact confirmations with the DBA.");
  process.exitCode=1;
});
