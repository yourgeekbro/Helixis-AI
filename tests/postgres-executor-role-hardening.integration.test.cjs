const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { Pool } = require("pg");

const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;

test("platform executor roles are stripped of elevated attributes, memberships and schema creation powers", {
  skip: !databaseUrl,
}, async () => {
  const admin = new Pool({ connectionString: databaseUrl, max: 3 });
  const helperRole = "helixis_executor_membership_" + process.pid;
  const executorRoles = [
    "helixis_platform_operator_executor",
    "helixis_platform_operator_recovery_executor",
    "helixis_platform_governance_executor",
  ];
  const createdRoles = [];

  try {
    const databaseName = (await admin.query("SELECT current_database() AS name")).rows[0].name;
    await admin.query(
      `CREATE ROLE ${helperRole} LOGIN PASSWORD '${randomBytes(16).toString("hex")}'`,
    );
    for (const role of executorRoles) {
      await admin.query(
        `CREATE ROLE ${role} LOGIN SUPERUSER CREATEDB CREATEROLE INHERIT REPLICATION BYPASSRLS`,
      );
      createdRoles.push(role);
      await admin.query(`GRANT pg_read_all_data TO ${role}`);
      await admin.query(`GRANT ${role} TO ${helperRole}`);
      await admin.query(`GRANT CREATE ON SCHEMA public TO ${role}`);
      await admin.query(
        `GRANT CREATE,TEMPORARY ON DATABASE "${databaseName.replace(/"/g, '""')}" TO ${role}`,
      );
      await admin.query(`ALTER ROLE ${role} SET search_path = public, pg_temp`);
    }

    const migration = require("node:fs").readFileSync(
      "db/migrations/0028_harden_platform_executor_roles.sql",
      "utf8",
    );
    await admin.query(migration);

    for (const role of executorRoles) {
      const result = await admin.query(
        `SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolinherit,
                rolreplication,rolbypassrls,rolconfig
           FROM pg_roles WHERE rolname=$1`,
        [role],
      );
      assert.equal(result.rows.length, 1);
      const state = result.rows[0];
      assert.equal(state.rolcanlogin, false, role + " LOGIN");
      assert.equal(state.rolsuper, false, role + " SUPERUSER");
      assert.equal(state.rolcreatedb, false, role + " CREATEDB");
      assert.equal(state.rolcreaterole, false, role + " CREATEROLE");
      assert.equal(state.rolinherit, false, role + " INHERIT");
      assert.equal(state.rolreplication, false, role + " REPLICATION");
      assert.equal(state.rolbypassrls, false, role + " BYPASSRLS");
      assert.equal(state.rolconfig, null, role + " role-level settings");

      const memberships = await admin.query(
        `SELECT granted.rolname AS granted_role, member.rolname AS member_role
           FROM pg_auth_members am
           JOIN pg_roles granted ON granted.oid=am.roleid
           JOIN pg_roles member ON member.oid=am.member
          WHERE am.roleid=(SELECT oid FROM pg_roles WHERE rolname=$1)
             OR am.member=(SELECT oid FROM pg_roles WHERE rolname=$1)`,
        [role],
      );
      assert.deepEqual(memberships.rows, [], role + " memberships");

      const privileges = await admin.query(
        `SELECT has_database_privilege($1,current_database(),'CREATE') AS database_create,
                has_schema_privilege($1,'public','CREATE') AS public_schema_create,
                EXISTS (
                  SELECT 1
                    FROM pg_database d
                    CROSS JOIN LATERAL aclexplode(
                      COALESCE(d.datacl,acldefault('d',d.datdba))
                    ) acl
                    JOIN pg_roles grantee ON grantee.oid=acl.grantee
                   WHERE d.datname=current_database()
                     AND grantee.rolname=$1
                     AND acl.privilege_type='TEMPORARY'
                ) AS direct_database_temp_grant`,
        [role],
      );
      assert.equal(privileges.rows[0].database_create, false, role + " database CREATE");
      assert.equal(privileges.rows[0].direct_database_temp_grant, false, role + " direct database TEMP grant");
      assert.equal(privileges.rows[0].public_schema_create, false, role + " public CREATE");
    }
  } finally {
    for (const role of createdRoles) {
      await admin.query(`DROP OWNED BY ${role}`);
    }
    await admin.query(`DROP OWNED BY ${helperRole}`);
    await admin.query(`DROP ROLE IF EXISTS ${helperRole}`);
    for (const role of createdRoles) {
      await admin.query(`DROP ROLE IF EXISTS ${role}`);
    }
    await admin.end();
  }
});
