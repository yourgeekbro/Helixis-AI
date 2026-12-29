const test = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const { PostgresOrganizationAccessRepository } = require("../.test-dist/lib/server/auth/postgres-organization-access-repository.js");
const { createOrganization, createFacility } = require("../.test-dist/lib/domain/identity/organization-lifecycle.js");
const { resolveOrganizationAccess } = require("../.test-dist/lib/server/auth/organization-access.js");
const { authorizeClinicalWorkspace, authorizeIntegrationConsole } = require("../.test-dist/lib/server/auth/product-access.js");
const { createOrganizationInvitation, acceptOrganizationInvitation } = require("../.test-dist/lib/server/auth/invitations.js");
const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;

test("PostgreSQL tenant authorization enforces RLS, granular roles, facility scope and single-use invitations", {
  skip: !databaseUrl,
}, async () => {
  const admin = new Pool({ connectionString: databaseUrl, max: 8 });
  const role = "helixis_org_auth_" + process.pid;
  const password = randomBytes(24).toString("hex");
  let appPool;
  const tables = [
    "helixis_invitation_facilities", "helixis_invitation_roles",
    "helixis_organization_invitations", "helixis_membership_facilities",
    "helixis_membership_roles", "helixis_organization_memberships",
    "helixis_organization_roles", "helixis_organization_facilities", "helixis_organizations",
  ].join(",");
  async function transaction(pool, work) {
    const connection = await pool.connect();
    try {
      await connection.query("BEGIN");
      const result = await work({
        async query(sql, parameters = []) {
          const value = await connection.query(sql, parameters);
          return { rows: value.rows };
        },
      });
      await connection.query("COMMIT");
      return result;
    } catch (error) {
      await connection.query("ROLLBACK");
      throw error;
    } finally {
      connection.release();
    }
  }
  try {
    await admin.query(fs.readFileSync("db/migrations/0009_tenant_authorization.sql", "utf8"));
    await admin.query("CREATE ROLE " + role + " LOGIN PASSWORD '" + password +
      "' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
    await admin.query("GRANT USAGE ON SCHEMA public TO " + role);
    await admin.query("GRANT SELECT,INSERT ON " +
      "helixis_organizations,helixis_organization_facilities,helixis_organization_roles," +
      "helixis_organization_memberships,helixis_membership_roles,helixis_membership_facilities," +
      "helixis_organization_invitations,helixis_invitation_roles,helixis_invitation_facilities TO " + role);
    await admin.query("GRANT UPDATE (status,accepted_at,accepted_issuer,accepted_subject) " +
      "ON helixis_organization_invitations TO " + role);

    const appUrl = new URL(databaseUrl);
    appUrl.username = role;
    appUrl.password = password;
    appPool = new Pool({ connectionString: appUrl.toString(), max: 8 });
    const database = {
      async query(sql, parameters = []) {
        const result = await appPool.query(sql, parameters);
        return { rows: result.rows };
      },
      transaction: (work) => transaction(appPool, work),
    };
    const repository = new PostgresOrganizationAccessRepository(database);
    const now = new Date().toISOString();
    const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const owner = {
      issuer: "https://identity.example.test", subject: "owner-1",
      displayName: "Synthetic Owner", email: "owner@example.test", emailVerified: true,
      authenticatedAt: new Date(Date.now() - 60000).toISOString(), expiresAt: expires,
    };

    const organization = await createOrganization({
      name: "Synthetic Hospital", type: "HOSPITAL", tenantId: "tenant-one", ownerRoleId: "role-owner",
    }, owner, repository, now);
    assert.equal(organization.status, "PENDING_REVIEW");
    const pending = await repository.findMembership({
      issuer: owner.issuer, subject: owner.subject, tenantId: "tenant-one",
    });
    assert.ok(pending);
    assert.equal(pending.organizationStatus, "PENDING_REVIEW");
    assert.equal(pending.membership.status, "ACTIVE");
    assert.equal((await resolveOrganizationAccess(owner, "tenant-one", undefined, repository, repository)).ok, false);

    await admin.query("UPDATE helixis_organizations SET status='ACTIVE' WHERE tenant_id='tenant-one'");
    const ownerAccess = await resolveOrganizationAccess(owner, "tenant-one", undefined, repository, repository);
    assert.equal(ownerAccess.ok, true);
    const ownerMembershipId = ownerAccess.context.membership.membershipId;
    await createFacility({
      facilityId: "facility-one", tenantId: "tenant-one", name: "Main Campus",
      timeZone: "Asia/Karachi",
    }, ownerAccess.context, repository, now);
    const ownerAfterFirstFacility = await resolveOrganizationAccess(owner, "tenant-one", undefined, repository, repository);
    await createFacility({
      facilityId: "facility-two", tenantId: "tenant-one", name: "North Campus",
      timeZone: "Asia/Karachi",
    }, ownerAfterFirstFacility.context, repository, now);
    const ownerWithFacilities = await resolveOrganizationAccess(owner, "tenant-one", undefined, repository, repository);
    assert.deepEqual([...ownerWithFacilities.context.facilityIds].sort(), ["facility-one","facility-two"]);
    assert.equal(ownerWithFacilities.context.membership.membershipId, ownerMembershipId);

    const invitation = await createOrganizationInvitation({
      invitationId: "invite-clinician-1", email: "Clinician@Example.test",
      roleIds: ["clinician"], facilityIds: ["facility-one"],
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    }, ownerWithFacilities.context, repository, now);
    const storedInvitation = await admin.query(
      "SELECT token_digest FROM helixis_organization_invitations WHERE tenant_id='tenant-one' AND invitation_id='invite-clinician-1'",
    );
    const { createHash } = require("node:crypto");
    const tokenDigest = createHash("sha256").update(invitation.token, "utf8").digest("hex");
    assert.equal(storedInvitation.rows[0].token_digest, tokenDigest);
    assert.notEqual(storedInvitation.rows[0].token_digest, invitation.token);

    const wrongEmail = {
      issuer: "https://identity.example.test", subject: "clinician-1",
      displayName: "Synthetic Clinician", email: "other@example.test", emailVerified: true,
      authenticatedAt: new Date(Date.now() - 30000).toISOString(), expiresAt: expires,
    };
    await assert.rejects(
      () => acceptOrganizationInvitation({
        tenantId: "tenant-one", token: invitation.token, acceptedAt: new Date().toISOString(),
      }, wrongEmail, repository),
      (error) => error.code === "EMAIL_MISMATCH",
    );
    const clinician = { ...wrongEmail, email: "clinician@example.test" };
    const accepted = await acceptOrganizationInvitation({
      tenantId: "tenant-one", token: invitation.token, acceptedAt: new Date().toISOString(),
    }, clinician, repository);
    assert.deepEqual(accepted.roleIds, ["clinician"]);
    assert.deepEqual(accepted.facilityIds, ["facility-one"]);
    await assert.rejects(
      () => acceptOrganizationInvitation({
        tenantId: "tenant-one", token: invitation.token, acceptedAt: new Date().toISOString(),
      }, clinician, repository),
      (error) => error.code === "ALREADY_USED",
    );

    const access = await resolveOrganizationAccess(clinician, "tenant-one", "facility-one", repository, repository);
    assert.equal(access.ok, true);
    assert.ok(access.context.permissions.has("clinical.patient_context.read"));
    assert.equal(access.context.permissions.has("integration.credentials.rotate"), false);
    const clinicalOk = await authorizeClinicalWorkspace(
      clinician, "tenant-one", "facility-one", "clinical.patient_context.read",
      { memberships: repository, roles: repository },
    );
    assert.equal(clinicalOk.ok, true);
    const wrongFacility = await authorizeClinicalWorkspace(
      clinician, "tenant-one", "facility-two", "clinical.patient_context.read",
      { memberships: repository, roles: repository },
    );
    assert.equal(wrongFacility.ok, false);
    assert.equal(wrongFacility.reason, "FACILITY_SCOPE_DENIED");
    const wrongProduct = await authorizeIntegrationConsole(
      clinician, "tenant-one", "facility-one", "integration.registry.read",
      { memberships: repository, roles: repository },
    );
    assert.equal(wrongProduct.ok, false);
    assert.equal(wrongProduct.reason, "PRODUCT_PERMISSION_DENIED");

    const concurrentInvite = await createOrganizationInvitation({
      invitationId: "invite-integration-1", email: "integrator@example.test",
      roleIds: ["integration-admin"], facilityIds: ["facility-one"],
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    }, ownerWithFacilities.context, repository, new Date().toISOString());
    const integrator = {
      issuer: "https://identity.example.test", subject: "integrator-1",
      displayName: "Synthetic Integrator", email: "integrator@example.test", emailVerified: true,
      authenticatedAt: new Date(Date.now() - 30000).toISOString(), expiresAt: expires,
    };
    const accepts = await Promise.allSettled(Array.from({ length: 8 }, () =>
      acceptOrganizationInvitation({
        tenantId: "tenant-one", token: concurrentInvite.token, acceptedAt: new Date().toISOString(),
      }, integrator, repository)));
    assert.equal(accepts.filter((item) => item.status === "fulfilled").length, 1);
    assert.equal(accepts.filter((item) => item.status === "rejected").length, 7);
    const integrationOk = await authorizeIntegrationConsole(
      integrator, "tenant-one", "facility-one", "integration.registry.read",
      { memberships: repository, roles: repository },
    );
    assert.equal(integrationOk.ok, true);
    const integrationClinical = await authorizeClinicalWorkspace(
      integrator, "tenant-one", "facility-one", "clinical.patient_context.read",
      { memberships: repository, roles: repository },
    );
    assert.equal(integrationClinical.ok, false);
    assert.equal(integrationClinical.reason, "PRODUCT_PERMISSION_DENIED");

    const secondOrganization = await createOrganization({
      name: "Synthetic Partner", type: "PARTNER", tenantId: "tenant-two", ownerRoleId: "role-owner",
    }, owner, repository, new Date().toISOString());
    assert.equal(secondOrganization.status, "PENDING_REVIEW");
    await admin.query("UPDATE helixis_organizations SET status='ACTIVE' WHERE tenant_id='tenant-two'");
    const secondMembership = await repository.findMembership({
      issuer: owner.issuer, subject: owner.subject, tenantId: "tenant-two",
    });
    assert.ok(secondMembership);
    assert.notEqual(secondMembership.membership.membershipId, ownerMembershipId);
    assert.equal((await repository.findMembership({
      issuer: clinician.issuer, subject: clinician.subject, tenantId: "tenant-two",
    })), null);

    const unscoped = await appPool.query("SELECT tenant_id FROM helixis_organizations");
    assert.deepEqual(unscoped.rows, []);
    const scopedToOtherTenant = await transaction(appPool, async (tx) => {
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)", ["tenant-two"]);
      return tx.query("SELECT tenant_id FROM helixis_organizations ORDER BY tenant_id");
    });
    assert.deepEqual(scopedToOtherTenant.rows.map((row) => row.tenant_id), ["tenant-two"]);
    const crossTenantMembership = await transaction(appPool, async (tx) => {
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)", ["tenant-two"]);
      return tx.query(
        "SELECT membership_id FROM helixis_organization_memberships " +
        "WHERE tenant_id='tenant-one' AND issuer=$1 AND subject=$2",
        [owner.issuer, owner.subject],
      );
    });
    assert.deepEqual(crossTenantMembership.rows, []);
    const noOwnerGrant = await appPool.query(
      "SELECT has_table_privilege(current_user,'helixis_organization_memberships','UPDATE') AS can_update_memberships",
    );
    assert.equal(noOwnerGrant.rows[0].can_update_memberships, false);
  } finally {
    if (appPool) await appPool.end();
    await admin.query("DROP TABLE IF EXISTS " + tables + " CASCADE");
    await admin.query("DROP OWNED BY " + role);
    await admin.query("DROP ROLE IF EXISTS " + role);
    await admin.end();
  }
});
