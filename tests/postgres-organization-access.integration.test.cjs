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
    "helixis_beta_onboarding_keys","helixis_beta_mutation_limits",
    "helixis_platform_governance_alert_resolutions", "helixis_platform_governance_alert_verifications", "helixis_platform_governance_alert_followups", "helixis_platform_governance_alert_events", "helixis_platform_governance_alert_outbox", "helixis_platform_governance_quorum_policy", "helixis_platform_operator_recovery_provisioning_events", "helixis_platform_operator_recovery_events", "helixis_platform_operator_recovery_approvals", "helixis_platform_operator_recovery_requests", "helixis_platform_operator_recovery_custodians", "helixis_platform_operator_recertification_events", "helixis_platform_operator_recertifications", "helixis_platform_operator_recertification_cycles", "helixis_platform_operator_provisioning_events", "helixis_platform_operator_change_events", "helixis_platform_operator_change_approvals", "helixis_platform_operator_change_requests", "helixis_platform_organization_evidence_events", "helixis_platform_organization_evidence", "helixis_platform_organization_review_events", "helixis_platform_organization_review_queue", "helixis_platform_operators", "helixis_organization_ownership_transfers", "helixis_organization_access_events", "helixis_invitation_facilities", "helixis_invitation_roles",
    "helixis_organization_invitations", "helixis_membership_facilities",
    "helixis_membership_roles", "helixis_organization_memberships",
    "helixis_organization_roles", "helixis_organization_facilities", "helixis_organizations",
    "helixis_oidc_authorization_transactions", "helixis_web_sessions",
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
    await admin.query(fs.readFileSync("db/migrations/0008_oidc_sessions.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0009_tenant_authorization.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0010_organization_access_lifecycle.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0011_facility_scope_administration.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0012_granular_role_administration.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0013_organization_onboarding_ownership.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0014_platform_operator_governance_evidence.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0015_platform_operator_workflow_controls.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0016_platform_operator_dba_provisioning.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0017_platform_operator_recertification_recovery.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0018_platform_governance_monitoring_alerts.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0019_platform_governance_alert_acknowledgement.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0020_platform_governance_alert_followup_evidence.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0021_platform_governance_alert_independent_verification.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0022_platform_governance_alert_controlled_resolution.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0023_platform_governance_alert_lifecycle_projection.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0043_beta_mutation_limits.sql","utf8"));
    // This focused fixture intentionally applies the tenant-access migrations only.
    // Keep its role permission constraint aligned with P81's expanded server contract;
    // the full ordered-migration integration test validates migration 0031 itself.
    await admin.query(`
      ALTER TABLE helixis_organization_roles
        DROP CONSTRAINT helixis_organization_roles_permissions_check;
      ALTER TABLE helixis_organization_roles
        ADD CONSTRAINT helixis_organization_roles_permissions_check CHECK (
          cardinality(permissions) <= 22 AND permissions <@ ARRAY[
            'platform.operations.manage','organization.profile.manage','organization.members.manage',
            'organization.facilities.manage','organization.roles.manage','organization.identity_providers.manage',
            'organization.audit.read','billing.manage','integration.registry.read','integration.registry.manage',
            'integration.connection.authorize','integration.credentials.rotate','integration.sync.read',
            'integration.audit.read','integration.metadata.read','developer.sandbox.manage',
            'clinical.patient_context.read','clinical.encounter.prepare','clinical.evidence.read',
            'clinical.evidence.review','clinical.audit.read'
          ]::TEXT[]
        );
    `);
    await admin.query("CREATE ROLE " + role + " LOGIN PASSWORD '" + password +
      "' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
    await admin.query("GRANT USAGE ON SCHEMA public TO " + role);
    await admin.query("GRANT SELECT,INSERT,UPDATE ON helixis_beta_mutation_limits TO "+role);
    await admin.query("GRANT SELECT,INSERT ON helixis_beta_onboarding_keys TO "+role);
    await admin.query("GRANT SELECT,INSERT ON " +
      "helixis_organizations,helixis_organization_facilities,helixis_organization_roles," +
      "helixis_organization_memberships,helixis_membership_roles,helixis_membership_facilities," +
      "helixis_organization_invitations,helixis_invitation_roles,helixis_invitation_facilities TO " + role);
    await admin.query("GRANT UPDATE (status,accepted_at,accepted_issuer,accepted_subject) " +
      "ON helixis_organization_invitations TO " + role);
    await admin.query("GRANT UPDATE (status,updated_at) ON helixis_organization_memberships TO " + role);
    await admin.query("GRANT UPDATE (status,updated_at) ON helixis_organization_facilities TO " + role);
    await admin.query("GRANT DELETE ON helixis_membership_facilities TO " + role);
    await admin.query("GRANT UPDATE (name,permissions,status) ON helixis_organization_roles TO " + role);
    await admin.query("GRANT DELETE ON helixis_membership_roles TO " + role);
    await admin.query("GRANT UPDATE (status) ON helixis_organization_invitations TO " + role);
    await admin.query("GRANT SELECT,INSERT ON helixis_organization_access_events TO " + role);
    await admin.query("GRANT SELECT ON helixis_platform_operators TO " + role);
    await admin.query("GRANT SELECT,INSERT,DELETE ON helixis_platform_organization_review_queue TO " + role);
    await admin.query("GRANT SELECT,INSERT ON helixis_platform_organization_review_events TO " + role);
    await admin.query("GRANT UPDATE (status,review_decision,review_reason,reviewed_at,reviewed_by_issuer,reviewed_by_subject,owner_issuer,owner_subject,updated_at) ON helixis_organizations TO " + role);
    await admin.query("GRANT SELECT,INSERT,UPDATE (status,resolved_at) ON helixis_organization_ownership_transfers TO " + role);
    await admin.query("GRANT SELECT,INSERT ON helixis_web_sessions TO " + role);
    await admin.query("GRANT UPDATE (revoked_at) ON helixis_web_sessions TO " + role);

    const appUrl = new URL(databaseUrl);
    appUrl.username = role;
    appUrl.password = password;
    appPool = new Pool({ connectionString: appUrl.toString(), max: 8 });
    const runtimeProvisioningPrivileges = await appPool.query(
      "SELECT has_function_privilege(current_user,'public.helixis_apply_approved_platform_operator_change(uuid,text)','EXECUTE') AS can_apply," +
      "has_table_privilege(current_user,'public.helixis_platform_operator_provisioning_events','SELECT') AS can_read_events," +
      "has_table_privilege(current_user,'public.helixis_platform_operators','INSERT') AS can_enroll," +
      "has_function_privilege(current_user,'public.helixis_apply_institutionally_approved_operator_recovery(uuid,text)','EXECUTE') AS can_recover," +
      "has_table_privilege(current_user,'public.helixis_platform_operator_recovery_custodians','SELECT') AS can_read_recovery_custodians," +
      "has_function_privilege(current_user,'public.helixis_resolve_platform_governance_alert(uuid,text,text,text,text,text)','EXECUTE') AS can_resolve_alert," +
      "has_table_privilege(current_user,'public.helixis_platform_governance_alert_resolutions','SELECT') AS can_read_alert_resolutions," +
      "has_table_privilege(current_user,'public.helixis_platform_governance_alert_lifecycle','SELECT') AS can_read_alert_lifecycle",
    );
    assert.equal(runtimeProvisioningPrivileges.rows[0].can_apply, false);
    assert.equal(runtimeProvisioningPrivileges.rows[0].can_read_events, false);
    assert.equal(runtimeProvisioningPrivileges.rows[0].can_enroll, false);
    assert.equal(runtimeProvisioningPrivileges.rows[0].can_recover, false);
    assert.equal(runtimeProvisioningPrivileges.rows[0].can_read_recovery_custodians, false);
    assert.equal(runtimeProvisioningPrivileges.rows[0].can_resolve_alert, false);
    assert.equal(runtimeProvisioningPrivileges.rows[0].can_read_alert_resolutions, false);
    assert.equal(runtimeProvisioningPrivileges.rows[0].can_read_alert_lifecycle, false);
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
    assert.deepEqual(await repository.findOwnedOrganizationStatus({ tenantId:"tenant-one", issuer:owner.issuer, subject:owner.subject }), {
      tenantId:"tenant-one", name:"Synthetic Hospital", type:"HOSPITAL", status:"PENDING_REVIEW",
    });
    assert.equal(await repository.findOwnedOrganizationStatus({tenantId:"tenant-one",issuer:owner.issuer,subject:"other-person"}),null);
    assert.equal(await repository.findOwnedOrganizationStatus({tenantId:"tenant-one",issuer:"https://other.example.test",subject:owner.subject}),null);
    assert.equal(await repository.findOwnedOrganizationStatus({tenantId:"unknown-tenant",issuer:owner.issuer,subject:owner.subject}),null);
    const evidenceId = "00000000-0000-4000-8000-000000000014";
    await admin.query(
      "INSERT INTO helixis_platform_organization_evidence " +
      "(evidence_id,tenant_id,evidence_type,issuer_name,evidence_reference,sha256_digest,submitted_by_issuer,submitted_by_subject) " +
      "VALUES ($1,$2,'LEGAL_REGISTRATION','Synthetic Registrar','opaque://evidence/registration-1',$3,$4,$5)",
      [evidenceId, "tenant-one", "a".repeat(64), owner.issuer, owner.subject],
    );
    await assert.rejects(() => admin.query(
      "UPDATE helixis_platform_organization_evidence SET status='VERIFIED',reviewed_by_issuer=$1,reviewed_by_subject=$2,reviewed_at=clock_timestamp(),review_rationale='self review' WHERE evidence_id=$3",
      [owner.issuer, owner.subject, evidenceId],
    ), /check constraint/i);
    await admin.query(
      "UPDATE helixis_platform_organization_evidence SET status='VERIFIED',reviewed_by_issuer=$1,reviewed_by_subject=$2,reviewed_at=clock_timestamp(),review_rationale='Verified synthetic registration metadata' WHERE evidence_id=$3",
      [owner.issuer, "independent-reviewer", evidenceId],
    );
    await admin.query(
      "INSERT INTO helixis_platform_organization_evidence_events(event_id,evidence_id,tenant_id,event_type,actor_issuer,actor_subject,rationale) VALUES ($1,$2,$3,'EVIDENCE_VERIFIED',$4,$5,'Verified synthetic evidence')",
      ["00000000-0000-4000-8000-000000000015", evidenceId, "tenant-one", owner.issuer, "independent-reviewer"],
    );
    await assert.rejects(() => admin.query(
      "UPDATE helixis_platform_organization_evidence_events SET rationale='tampered' WHERE event_id=$1",
      ["00000000-0000-4000-8000-000000000015"],
    ), /append-only/i);
    await admin.query(
      "INSERT INTO helixis_platform_operator_change_requests(request_id,action,target_issuer,target_subject,requested_by_issuer,requested_by_subject,rationale) VALUES ($1,'ENROLL','https://identity.example.test','new-operator',$2,$3,'Request synthetic operator enrollment')",
      ["00000000-0000-4000-8000-000000000016", owner.issuer, owner.subject],
    );
    await admin.query(
      "INSERT INTO helixis_platform_operators(issuer,subject,status) VALUES ($1,$2,'ACTIVE') ON CONFLICT DO NOTHING",
      [owner.issuer, "independent-reviewer"],
    );
    await assert.rejects(() => admin.query(
      "INSERT INTO helixis_platform_operator_change_approvals(request_id,reviewer_issuer,reviewer_subject,decision,rationale) VALUES ($1,$2,$3,'APPROVE','self approval')",
      ["00000000-0000-4000-8000-000000000016", owner.issuer, owner.subject],
    ), /cannot approve their own request/i);
    await admin.query(
      "INSERT INTO helixis_platform_operator_change_approvals(request_id,reviewer_issuer,reviewer_subject,decision,rationale) VALUES ($1,$2,$3,'APPROVE','Independent review')",
      ["00000000-0000-4000-8000-000000000016", owner.issuer, "independent-reviewer"],
    );
    await assert.rejects(() => admin.query(
      "UPDATE helixis_platform_operator_change_requests SET status='APPROVED',resolved_at=clock_timestamp() WHERE request_id=$1",
      ["00000000-0000-4000-8000-000000000016"],
    ), /Two distinct active platform operator approvals are required/i);
    await admin.query(
      "INSERT INTO helixis_platform_operators(issuer,subject,status) VALUES ($1,$2,'ACTIVE') ON CONFLICT DO NOTHING",
      [owner.issuer, "independent-reviewer-2"],
    );
    await admin.query(
      "INSERT INTO helixis_platform_operator_change_approvals(request_id,reviewer_issuer,reviewer_subject,decision,rationale) VALUES ($1,$2,$3,'APPROVE','Second independent review')",
      ["00000000-0000-4000-8000-000000000016", owner.issuer, "independent-reviewer-2"],
    );
    await admin.query(
      "UPDATE helixis_platform_operator_change_requests SET status='APPROVED',resolved_at=clock_timestamp() WHERE request_id=$1",
      ["00000000-0000-4000-8000-000000000016"],
    );
    const governanceEvents = await admin.query(
      "SELECT event_type,actor_subject FROM helixis_platform_operator_change_events WHERE request_id=$1 ORDER BY occurred_at,event_id",
      ["00000000-0000-4000-8000-000000000016"],
    );
    assert.deepEqual(governanceEvents.rows.map((row) => row.event_type),
      ["REQUESTED", "APPROVAL_RECORDED", "APPROVAL_RECORDED"]);
    assert.deepEqual(governanceEvents.rows.slice(1).map((row) => row.actor_subject).sort(),
      ["independent-reviewer", "independent-reviewer-2"]);
    await assert.rejects(() => admin.query(
      "UPDATE helixis_platform_operator_change_approvals SET rationale='tampered' WHERE request_id=$1",
      ["00000000-0000-4000-8000-000000000016"],
    ), /immutable/i);
    await assert.rejects(() => admin.query(
      "UPDATE helixis_platform_operator_change_requests SET target_subject='replacement' WHERE request_id=$1",
      ["00000000-0000-4000-8000-000000000016"],
    ), /details are immutable/i);
    await assert.rejects(() => admin.query(
      "UPDATE helixis_platform_operator_change_requests SET status='REJECTED',resolved_at=clock_timestamp() WHERE request_id=$1",
      ["00000000-0000-4000-8000-000000000016"],
    ), /Invalid platform operator change request transition/i);
    await assert.rejects(() => admin.query(
      "UPDATE helixis_platform_operator_change_events SET rationale='tampered' WHERE request_id=$1",
      ["00000000-0000-4000-8000-000000000016"],
    ), /immutable/i);
    await assert.rejects(() => admin.query(
      "INSERT INTO helixis_platform_operator_change_approvals(request_id,reviewer_issuer,reviewer_subject,decision,rationale) VALUES ($1,$2,$3,'APPROVE','Late approval')",
      ["00000000-0000-4000-8000-000000000016", owner.issuer, "independent-reviewer"],
    ), /not pending/i);
    await admin.query(
      "INSERT INTO helixis_platform_operator_change_requests(request_id,action,target_issuer,target_subject,requested_by_issuer,requested_by_subject,rationale,expires_at) VALUES ($1,'ENROLL','https://identity.example.test','expired-operator',$2,$3,'Expired synthetic request',clock_timestamp()-INTERVAL '1 second')",
      ["00000000-0000-4000-8000-000000000017", owner.issuer, owner.subject],
    );
    await assert.rejects(() => admin.query(
      "INSERT INTO helixis_platform_operator_change_approvals(request_id,reviewer_issuer,reviewer_subject,decision,rationale) VALUES ($1,$2,$3,'APPROVE','Expired request approval')",
      ["00000000-0000-4000-8000-000000000017", owner.issuer, "independent-reviewer"],
    ), /has expired/i);

    const dbSession = await admin.query("SELECT session_user::text AS session_user");
    await admin.query(
      "SELECT public.helixis_apply_approved_platform_operator_change($1,$2)",
      ["00000000-0000-4000-8000-000000000016", "CHG-P65-ENROLL-001"],
    );
    const enrolledOperator = await admin.query(
      "SELECT status FROM helixis_platform_operators WHERE issuer=$1 AND subject='new-operator'",
      [owner.issuer],
    );
    assert.equal(enrolledOperator.rows[0].status, "ACTIVE");
    const appliedRequest = await admin.query(
      "SELECT status FROM helixis_platform_operator_change_requests WHERE request_id=$1",
      ["00000000-0000-4000-8000-000000000016"],
    );
    assert.equal(appliedRequest.rows[0].status, "APPLIED");
    await assert.rejects(() => admin.query(
      "SELECT public.helixis_apply_approved_platform_operator_change($1,$2)",
      ["00000000-0000-4000-8000-000000000016", "CHG-P65-REPLAY"],
    ), /must be APPROVED/i);

    async function createApprovedOperatorChange(requestId, action, targetSubject) {
      await admin.query(
        "INSERT INTO helixis_platform_operator_change_requests(request_id,action,target_issuer,target_subject,requested_by_issuer,requested_by_subject,rationale) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [requestId, action, owner.issuer, targetSubject, owner.issuer, owner.subject,
          "P65 synthetic " + action.toLowerCase() + " request"],
      );
      for (const reviewerSubject of ["independent-reviewer", "independent-reviewer-2"]) {
        await admin.query(
          "INSERT INTO helixis_platform_operator_change_approvals(request_id,reviewer_issuer,reviewer_subject,decision,rationale) VALUES ($1,$2,$3,'APPROVE',$4)",
          [requestId, owner.issuer, reviewerSubject, "Independent P65 " + action.toLowerCase() + " approval"],
        );
      }
      await admin.query(
        "UPDATE helixis_platform_operator_change_requests SET status='APPROVED',resolved_at=clock_timestamp() WHERE request_id=$1",
        [requestId],
      );
    }

    await createApprovedOperatorChange(
      "00000000-0000-4000-8000-000000000018", "SUSPEND", "new-operator",
    );
    await admin.query(
      "SELECT public.helixis_apply_approved_platform_operator_change($1,$2)",
      ["00000000-0000-4000-8000-000000000018", "CHG-P65-SUSPEND-001"],
    );
    const suspendedOperator = await admin.query(
      "SELECT status FROM helixis_platform_operators WHERE issuer=$1 AND subject='new-operator'",
      [owner.issuer],
    );
    assert.equal(suspendedOperator.rows[0].status, "SUSPENDED");

    await createApprovedOperatorChange(
      "00000000-0000-4000-8000-000000000019", "REACTIVATE", "new-operator",
    );
    await admin.query(
      "SELECT public.helixis_apply_approved_platform_operator_change($1,$2)",
      ["00000000-0000-4000-8000-000000000019", "CHG-P65-REACTIVATE-001"],
    );
    const reactivatedOperator = await admin.query(
      "SELECT status FROM helixis_platform_operators WHERE issuer=$1 AND subject='new-operator'",
      [owner.issuer],
    );
    assert.equal(reactivatedOperator.rows[0].status, "ACTIVE");

    await createApprovedOperatorChange(
      "00000000-0000-4000-8000-000000000020", "ENROLL", "new-operator",
    );
    await assert.rejects(() => admin.query(
      "SELECT public.helixis_apply_approved_platform_operator_change($1,$2)",
      ["00000000-0000-4000-8000-000000000020", "CHG-P65-DUPLICATE"],
    ), /already exists/i);
    const appliedEvents = await admin.query(
      "SELECT action,target_subject,database_session_user,execution_role,change_reference " +
      "FROM helixis_platform_operator_provisioning_events WHERE request_id=ANY($1::uuid[]) ORDER BY applied_at,event_id",
      [["00000000-0000-4000-8000-000000000016","00000000-0000-4000-8000-000000000018","00000000-0000-4000-8000-000000000019"]],
    );
    assert.deepEqual(appliedEvents.rows.map((row) => row.action), ["ENROLL","SUSPEND","REACTIVATE"]);
    assert.deepEqual(appliedEvents.rows.map((row) => row.target_subject), ["new-operator","new-operator","new-operator"]);
    assert.ok(appliedEvents.rows.every((row) => row.database_session_user === dbSession.rows[0].session_user));
    assert.ok(appliedEvents.rows.every((row) => row.execution_role === "helixis_platform_operator_executor"));
    assert.deepEqual(appliedEvents.rows.map((row) => row.change_reference),
      ["CHG-P65-ENROLL-001","CHG-P65-SUSPEND-001","CHG-P65-REACTIVATE-001"]);
    await assert.rejects(() => admin.query(
      "UPDATE helixis_platform_operator_provisioning_events SET change_reference='tampered' WHERE request_id=$1",
      ["00000000-0000-4000-8000-000000000016"],
    ), /immutable/i);

    // P66 recertification: self-attestation, independent review, due-state visibility,
    // and immutable audit history. Overdue status does not mutate the operator allowlist.
    const recertCycle = "00000000-0000-4000-8000-000000000021";
    const recertId = "00000000-0000-4000-8000-000000000022";
    const overdueRecertId = "00000000-0000-4000-8000-000000000023";
    await admin.query(
      "INSERT INTO helixis_platform_operator_recertification_cycles(cycle_id,cycle_name,due_at,created_by_issuer,created_by_subject) VALUES ($1,'P66 synthetic annual recertification',clock_timestamp()+INTERVAL '3 days',$2,$3)",
      [recertCycle, owner.issuer, owner.subject],
    );
    await admin.query(
      "INSERT INTO helixis_platform_operator_recertifications(recertification_id,cycle_id,operator_issuer,operator_subject,due_at,assigned_by_issuer,assigned_by_subject) VALUES ($1,$2,$3,'independent-reviewer',clock_timestamp()+INTERVAL '3 days',$3,$4)",
      [recertId, recertCycle, owner.issuer, owner.subject],
    );
    await admin.query(
      "INSERT INTO helixis_platform_operator_recertifications(recertification_id,cycle_id,operator_issuer,operator_subject,due_at,assigned_by_issuer,assigned_by_subject) VALUES ($1,$2,$3,'independent-reviewer-2',clock_timestamp()-INTERVAL '1 second',$3,$4)",
      [overdueRecertId, recertCycle, owner.issuer, owner.subject],
    );
    await assert.rejects(() => admin.query(
      "UPDATE helixis_platform_operator_recertifications SET status='ATTESTED',attested_by_issuer=$1,attested_by_subject='wrong-operator',attested_at=clock_timestamp(),evidence_reference='vault://p66/recert-1',evidence_sha256=$2 WHERE recertification_id=$3",
      [owner.issuer, "b".repeat(64), recertId],
    ), /Only the assigned operator/i);
    await admin.query(
      "UPDATE helixis_platform_operator_recertifications SET status='ATTESTED',attested_by_issuer=$1,attested_by_subject='independent-reviewer',attested_at=clock_timestamp(),evidence_reference='vault://p66/recert-1',evidence_sha256=$2 WHERE recertification_id=$3",
      [owner.issuer, "b".repeat(64), recertId],
    );
    await assert.rejects(() => admin.query(
      "UPDATE helixis_platform_operator_recertifications SET status='CONFIRMED',reviewed_by_issuer=$1,reviewed_by_subject='independent-reviewer',reviewed_at=clock_timestamp(),review_rationale='self review' WHERE recertification_id=$2",
      [owner.issuer, recertId],
    ), /cannot review their own/i);
    await admin.query(
      "UPDATE helixis_platform_operator_recertifications SET status='CONFIRMED',reviewed_by_issuer=$1,reviewed_by_subject='independent-reviewer-2',reviewed_at=clock_timestamp(),review_rationale='Independent synthetic recertification review' WHERE recertification_id=$2",
      [owner.issuer, recertId],
    );
    const recertStatuses = await admin.query(
      "SELECT recertification_id,effective_status FROM helixis_platform_operator_recertification_status WHERE recertification_id=ANY($1::uuid[])",
      [[recertId, overdueRecertId]],
    );
    assert.equal(recertStatuses.rows.find((row) => row.recertification_id===recertId).effective_status,"CONFIRMED");
    assert.equal(recertStatuses.rows.find((row) => row.recertification_id===overdueRecertId).effective_status,"OVERDUE");
    const recertEvents = await admin.query(
      "SELECT event_type FROM helixis_platform_operator_recertification_events WHERE recertification_id=$1 ORDER BY occurred_at,event_id",
      [recertId],
    );
    assert.deepEqual(recertEvents.rows.map((row) => row.event_type),["ASSIGNED","ATTESTED","CONFIRMED"]);
    await assert.rejects(() => admin.query(
      "UPDATE helixis_platform_operator_recertification_events SET rationale='tampered' WHERE recertification_id=$1",
      [recertId],
    ), /immutable/i);

    // Emergency recovery uses a separate DBA-provisioned custodian set. Prove it
    // works even when no platform operators remain active.
    const recoveryCustodianA = "recovery-custodian-a";
    const recoveryCustodianB = "recovery-custodian-b";
    await admin.query(
      "INSERT INTO helixis_platform_operator_recovery_custodians(issuer,subject,status) VALUES ($1,$2,'ACTIVE'),($1,$3,'ACTIVE')",
      [owner.issuer, recoveryCustodianA, recoveryCustodianB],
    );
    const recoveryRequestId = "00000000-0000-4000-8000-000000000024";

    const refreshedAlerts = await admin.query(
      "SELECT public.helixis_refresh_platform_governance_alerts() AS emitted",
    );
    assert.ok(refreshedAlerts.rows[0].emitted >= 1);
    const alertToAcknowledge = await admin.query(
      "SELECT alert_id FROM helixis_platform_governance_alert_outbox WHERE status='PENDING' ORDER BY created_at LIMIT 1",
    );
    assert.ok(alertToAcknowledge.rows[0]);
    const acknowledgement = await admin.query(
      "SELECT public.helixis_acknowledge_platform_governance_alert($1,$2,$3,$4) AS acknowledged",
      [alertToAcknowledge.rows[0].alert_id,"https://identity.example.test","independent-reviewer","Reviewed synthetic governance alert; follow-up recorded in the institutional incident process."],
    );
    assert.equal(acknowledgement.rows[0].acknowledged,alertToAcknowledge.rows[0].alert_id);
    const acknowledgedAlert = await admin.query(
      "SELECT status,acknowledged_by,acknowledged_by_issuer,acknowledged_by_subject,acknowledgement_rationale FROM helixis_platform_governance_alert_outbox WHERE alert_id=$1",
      [alertToAcknowledge.rows[0].alert_id],
    );
    assert.equal(acknowledgedAlert.rows[0].status,"ACKNOWLEDGED");
    assert.equal(acknowledgedAlert.rows[0].acknowledged_by_issuer,"https://identity.example.test");
    assert.equal(acknowledgedAlert.rows[0].acknowledged_by_subject,"independent-reviewer");
    assert.match(acknowledgedAlert.rows[0].acknowledged_by,/independent-reviewer/);
    assert.match(acknowledgedAlert.rows[0].acknowledgement_rationale,/institutional incident process/);
    const alertAudit = await admin.query(
      "SELECT event_type,actor_issuer,actor_subject,rationale FROM helixis_platform_governance_alert_events WHERE alert_id=$1",
      [alertToAcknowledge.rows[0].alert_id],
    );
    assert.equal(alertAudit.rows.length,1);
    assert.equal(alertAudit.rows[0].event_type,"ACKNOWLEDGED");
    assert.equal(alertAudit.rows[0].actor_subject,"independent-reviewer");
    await assert.rejects(
      () => admin.query("SELECT public.helixis_acknowledge_platform_governance_alert($1,$2,$3,$4)",
        [alertToAcknowledge.rows[0].alert_id,"https://identity.example.test","independent-reviewer","Replay attempt"]),
      /not pending or delivery-failed/i,
    );
    await assert.rejects(
      () => admin.query("UPDATE helixis_platform_governance_alert_outbox SET acknowledgement_rationale='tampered' WHERE alert_id=$1",
        [alertToAcknowledge.rows[0].alert_id]),
      /immutable/i,
    );
    await assert.rejects(
      () => admin.query("UPDATE helixis_platform_governance_alert_events SET rationale='tampered' WHERE alert_id=$1",
        [alertToAcknowledge.rows[0].alert_id]),
      /immutable/i,
    );

    // P69: append-only operator follow-up metadata is distinct from acknowledgement.
    const followupId = await admin.query(
      "SELECT public.helixis_record_platform_governance_alert_followup($1,$2,$3,$4,$5,$6,$7) AS followup_id",
      [alertToAcknowledge.rows[0].alert_id,"REMEDIATION_REPORTED",
        "https://identity.example.test","independent-reviewer",
        "Synthetic follow-up reported; independent institutional verification remains outstanding.",
        "vault://governance/followup/p69-001","e".repeat(64)],
    );
    const followup = await admin.query(
      "SELECT followup_type,actor_issuer,actor_subject,rationale,evidence_reference,evidence_sha256 " +
      "FROM helixis_platform_governance_alert_followups WHERE followup_id=$1",
      [followupId.rows[0].followup_id],
    );
    assert.equal(followup.rows[0].followup_type,"REMEDIATION_REPORTED");
    assert.equal(followup.rows[0].actor_subject,"independent-reviewer");
    assert.equal(followup.rows[0].evidence_reference,"vault://governance/followup/p69-001");
    assert.equal(followup.rows[0].evidence_sha256,"e".repeat(64));
    await assert.rejects(
      () => admin.query("UPDATE helixis_platform_governance_alert_followups SET rationale='tampered' WHERE followup_id=$1",
        [followupId.rows[0].followup_id]),
      /immutable/i,
    );
    await assert.rejects(
      () => admin.query("DELETE FROM helixis_platform_governance_alert_followups WHERE followup_id=$1",
        [followupId.rows[0].followup_id]),
      /immutable/i,
    );
    await assert.rejects(
      () => admin.query(
        "SELECT public.helixis_record_platform_governance_alert_followup($1,'REMEDIATION_REPORTED',$2,$3,'No evidence digest','vault://missing-digest',NULL)",
        [alertToAcknowledge.rows[0].alert_id,"https://identity.example.test","independent-reviewer"],
      ),
      /must be supplied together/i,
    );
    await assert.rejects(
      () => admin.query(
        "SELECT public.helixis_record_platform_governance_alert_followup($1,'INVESTIGATION_STARTED',$2,'suspended-operator','Inactive actor',NULL,NULL)",
        [alertToAcknowledge.rows[0].alert_id,"https://identity.example.test"],
      ),
      /active platform operator is required/i,
    );

    // P70: only a different active operator may independently assess reported remediation.
    const verificationId = await admin.query(
      "SELECT public.helixis_record_platform_governance_alert_verification($1,$2,$3,$4,$5,$6,$7) AS verification_id",
      [followupId.rows[0].followup_id,"VERIFIED",owner.issuer,"independent-reviewer-2",
        "Synthetic independent review; referenced evidence inspected under the test contract.",
        "vault://governance/verification/p70-001","f".repeat(64)],
    );
    const verification = await admin.query(
      "SELECT verification_result,verifier_issuer,verifier_subject,rationale,evidence_reference,evidence_sha256 " +
      "FROM helixis_platform_governance_alert_verifications WHERE verification_id=$1",
      [verificationId.rows[0].verification_id],
    );
    assert.equal(verification.rows[0].verification_result,"VERIFIED");
    assert.equal(verification.rows[0].verifier_subject,"independent-reviewer-2");
    assert.equal(verification.rows[0].evidence_reference,"vault://governance/verification/p70-001");
    assert.equal(verification.rows[0].evidence_sha256,"f".repeat(64));
    await assert.rejects(
      () => admin.query("SELECT public.helixis_record_platform_governance_alert_verification($1,'VERIFIED',$2,$3,'Self verification',NULL,NULL)",
        [followupId.rows[0].followup_id,"https://identity.example.test","independent-reviewer"]),
      /cannot verify their own report/i,
    );
    await assert.rejects(
      () => admin.query("UPDATE helixis_platform_governance_alert_verifications SET rationale='tampered' WHERE verification_id=$1",
        [verificationId.rows[0].verification_id]),
      /immutable/i,
    );
    await assert.rejects(
      () => admin.query("DELETE FROM helixis_platform_governance_alert_verifications WHERE verification_id=$1",
        [verificationId.rows[0].verification_id]),
      /immutable/i,
    );
    const alertAfterVerification = await admin.query(
      "SELECT status FROM helixis_platform_governance_alert_outbox WHERE alert_id=$1",
      [alertToAcknowledge.rows[0].alert_id],
    );
    assert.equal(alertAfterVerification.rows[0].status,"ACKNOWLEDGED",
      "verification must not implicitly close or mutate the alert");
    // P71: only the latest VERIFIED assessment and a third active operator can resolve.
    await admin.query(
      "INSERT INTO helixis_platform_operators(issuer,subject,status) VALUES ($1,'independent-reviewer-3','ACTIVE') ON CONFLICT DO NOTHING",
      [owner.issuer],
    );
    const notVerifiedId = await admin.query(
      "SELECT public.helixis_record_platform_governance_alert_verification($1,'NOT_VERIFIED',$2,'independent-reviewer-2','Synthetic negative assessment',NULL,NULL) AS verification_id",
      [followupId.rows[0].followup_id,owner.issuer],
    );
    await assert.rejects(
      () => admin.query("SELECT public.helixis_resolve_platform_governance_alert($1,$2,'independent-reviewer-3','Must not resolve negative assessment',NULL,NULL)",
        [notVerifiedId.rows[0].verification_id,owner.issuer]),
      /Only a VERIFIED remediation assessment/i,
    );
    const inconclusiveId = await admin.query(
      "SELECT public.helixis_record_platform_governance_alert_verification($1,'INCONCLUSIVE',$2,'independent-reviewer-2','Synthetic inconclusive assessment',NULL,NULL) AS verification_id",
      [followupId.rows[0].followup_id,owner.issuer],
    );
    await assert.rejects(
      () => admin.query("SELECT public.helixis_resolve_platform_governance_alert($1,$2,'independent-reviewer-3','Must not resolve inconclusive assessment',NULL,NULL)",
        [inconclusiveId.rows[0].verification_id,owner.issuer]),
      /Only a VERIFIED remediation assessment/i,
    );
    await assert.rejects(
      () => admin.query("SELECT public.helixis_resolve_platform_governance_alert($1,$2,'independent-reviewer-3','Stale verification',NULL,NULL)",
        [verificationId.rows[0].verification_id,owner.issuer]),
      /latest remediation assessment must be VERIFIED/i,
    );
    const finalVerification = await admin.query(
      "SELECT public.helixis_record_platform_governance_alert_verification($1,'VERIFIED',$2,'independent-reviewer-2','Latest synthetic assessment confirms reported remediation',NULL,NULL) AS verification_id",
      [followupId.rows[0].followup_id,owner.issuer],
    );
    await assert.rejects(
      () => admin.query("SELECT public.helixis_resolve_platform_governance_alert($1,$2,'independent-reviewer','Reporter cannot resolve',NULL,NULL)",
        [finalVerification.rows[0].verification_id,owner.issuer]),
      /remediation reporter cannot resolve/i,
    );
    await assert.rejects(
      () => admin.query("SELECT public.helixis_resolve_platform_governance_alert($1,$2,'independent-reviewer-2','Verifier cannot resolve',NULL,NULL)",
        [finalVerification.rows[0].verification_id,owner.issuer]),
      /independent verifier cannot also resolve/i,
    );
    await assert.rejects(
      () => admin.query("SELECT public.helixis_resolve_platform_governance_alert($1,$2,'suspended-operator','Inactive resolver',NULL,NULL)",
        [finalVerification.rows[0].verification_id,owner.issuer]),
      /active platform operator is required/i,
    );
    const resolutionId = await admin.query(
      "SELECT public.helixis_resolve_platform_governance_alert($1,$2,'independent-reviewer-3',$3,$4,$5) AS resolution_id",
      [finalVerification.rows[0].verification_id,owner.issuer,
        "Third-party operations owner accepted the independently verified remediation.",
        "vault://governance/resolution/p71-001","a".repeat(64)],
    );
    const resolution = await admin.query(
      "SELECT alert_id,followup_id,verification_id,resolution_type,resolver_issuer,resolver_subject,rationale,evidence_reference,evidence_sha256 " +
      "FROM helixis_platform_governance_alert_resolutions WHERE resolution_id=$1",
      [resolutionId.rows[0].resolution_id],
    );
    assert.equal(resolution.rows[0].alert_id,alertToAcknowledge.rows[0].alert_id);
    assert.equal(resolution.rows[0].followup_id,followupId.rows[0].followup_id);
    assert.equal(resolution.rows[0].verification_id,finalVerification.rows[0].verification_id);
    assert.equal(resolution.rows[0].resolution_type,"REMEDIATION_VERIFIED");
    assert.equal(resolution.rows[0].resolver_subject,"independent-reviewer-3");
    assert.equal(resolution.rows[0].evidence_reference,"vault://governance/resolution/p71-001");
    assert.equal(resolution.rows[0].evidence_sha256,"a".repeat(64));
    await assert.rejects(
      () => admin.query("UPDATE helixis_platform_governance_alert_resolutions SET rationale='tampered' WHERE resolution_id=$1",
        [resolutionId.rows[0].resolution_id]),
      /immutable/i,
    );
    await assert.rejects(
      () => admin.query("DELETE FROM helixis_platform_governance_alert_resolutions WHERE resolution_id=$1",
        [resolutionId.rows[0].resolution_id]),
      /immutable/i,
    );
    await assert.rejects(
      () => admin.query("SELECT public.helixis_resolve_platform_governance_alert($1,$2,'independent-reviewer-3','Duplicate resolution',NULL,NULL)",
        [finalVerification.rows[0].verification_id,owner.issuer]),
      /already has a resolution record/i,
    );
    await assert.rejects(
      () => admin.query("SELECT public.helixis_record_platform_governance_alert_verification($1,'NOT_VERIFIED',$2,'independent-reviewer-2','Attempt after resolution',NULL,NULL)",
        [followupId.rows[0].followup_id,owner.issuer]),
      /cannot be appended after alert resolution/i,
    );
    const alertAfterResolution = await admin.query(
      "SELECT status,acknowledgement_rationale FROM helixis_platform_governance_alert_outbox WHERE alert_id=$1",
      [alertToAcknowledge.rows[0].alert_id],
    );
    assert.equal(alertAfterResolution.rows[0].status,"ACKNOWLEDGED",
      "formal resolution is a separate ledger record and must not mutate the alert row");
    assert.equal(alertAfterResolution.rows[0].acknowledgement_rationale,acknowledgedAlert.rows[0].acknowledgement_rationale);
    const lifecycleProjection = await admin.query(
      "SELECT lifecycle_status,source_status,resolution_id,resolution_type,resolver_subject,followup_id,verification_id " +
      "FROM helixis_platform_governance_alert_lifecycle WHERE alert_id=$1",
      [alertToAcknowledge.rows[0].alert_id],
    );
    assert.equal(lifecycleProjection.rows.length,1);
    assert.equal(lifecycleProjection.rows[0].lifecycle_status,"RESOLVED");
    assert.equal(lifecycleProjection.rows[0].source_status,"ACKNOWLEDGED");
    assert.equal(lifecycleProjection.rows[0].resolution_id,resolutionId.rows[0].resolution_id);
    assert.equal(lifecycleProjection.rows[0].resolution_type,"REMEDIATION_VERIFIED");
    assert.equal(lifecycleProjection.rows[0].resolver_subject,"independent-reviewer-3");
    assert.equal(lifecycleProjection.rows[0].followup_id,followupId.rows[0].followup_id);
    assert.equal(lifecycleProjection.rows[0].verification_id,finalVerification.rows[0].verification_id);

    await admin.query("UPDATE helixis_platform_operators SET status='SUSPENDED' WHERE status='ACTIVE'");
    const noActiveOperators = await admin.query("SELECT count(*)::int AS count FROM helixis_platform_operators WHERE status='ACTIVE'");
    assert.equal(noActiveOperators.rows[0].count,0);
    await admin.query(
      "INSERT INTO helixis_platform_operator_recovery_requests(recovery_request_id,action,target_issuer,target_subject,requested_by_issuer,requested_by_subject,rationale,institutional_evidence_reference,institutional_evidence_sha256) VALUES ($1,'ENROLL',$2,'recovered-platform-operator',$2,'institutional-breakglass-requester','Synthetic emergency recovery test','vault://p66/emergency-approval',$3)",
      [recoveryRequestId, owner.issuer, "c".repeat(64)],
    );
    await assert.rejects(() => admin.query(
      "INSERT INTO helixis_platform_operator_recovery_approvals(recovery_request_id,reviewer_issuer,reviewer_subject,decision,rationale) VALUES ($1,$2,'institutional-breakglass-requester','APPROVE','self approval')",
      [recoveryRequestId, owner.issuer],
    ), /cannot approve their own/i);
    for (const custodian of [recoveryCustodianA,recoveryCustodianB]) {
      await admin.query(
        "INSERT INTO helixis_platform_operator_recovery_approvals(recovery_request_id,reviewer_issuer,reviewer_subject,decision,rationale) VALUES ($1,$2,$3,'APPROVE','Independent institutional recovery approval')",
        [recoveryRequestId, owner.issuer, custodian],
      );
    }
    await admin.query(
      "UPDATE helixis_platform_operator_recovery_requests SET status='APPROVED',resolved_at=clock_timestamp() WHERE recovery_request_id=$1",
      [recoveryRequestId],
    );
    await admin.query(
      "SELECT public.helixis_apply_institutionally_approved_operator_recovery($1,$2)",
      [recoveryRequestId,"CHG-P66-RECOVERY-001"],
    );
    const recoveredOperator = await admin.query(
      "SELECT status FROM helixis_platform_operators WHERE issuer=$1 AND subject='recovered-platform-operator'",
      [owner.issuer],
    );
    assert.equal(recoveredOperator.rows[0].status,"ACTIVE");
    await assert.rejects(() => admin.query(
      "SELECT public.helixis_apply_institutionally_approved_operator_recovery($1,$2)",
      [recoveryRequestId,"CHG-P66-RECOVERY-REPLAY"],
    ), /must be APPROVED/i);
    const recoveryEvents = await admin.query(
      "SELECT event_type FROM helixis_platform_operator_recovery_events WHERE recovery_request_id=$1 ORDER BY occurred_at,event_id",
      [recoveryRequestId],
    );
    assert.deepEqual(recoveryEvents.rows.map((row) => row.event_type),
      ["REQUESTED","APPROVAL_RECORDED","APPROVAL_RECORDED","APPLIED"]);
    const recoveryProvisioning = await admin.query(
      "SELECT action,target_subject,database_session_user,execution_role,change_reference,institutional_evidence_sha256 FROM helixis_platform_operator_recovery_provisioning_events WHERE recovery_request_id=$1",
      [recoveryRequestId],
    );
    assert.equal(recoveryProvisioning.rows[0].action,"ENROLL");
    assert.equal(recoveryProvisioning.rows[0].target_subject,"recovered-platform-operator");
    assert.equal(recoveryProvisioning.rows[0].execution_role,"helixis_platform_operator_recovery_executor");
    assert.equal(recoveryProvisioning.rows[0].change_reference,"CHG-P66-RECOVERY-001");
    assert.equal(recoveryProvisioning.rows[0].institutional_evidence_sha256,"c".repeat(64));
    await assert.rejects(() => admin.query(
      "UPDATE helixis_platform_operator_recovery_provisioning_events SET change_reference='tampered' WHERE recovery_request_id=$1",
      [recoveryRequestId],
    ), /immutable/i);

    // P67: health view, controlled pending-request expiry and deduplicated alerts.
    await admin.query(
      "INSERT INTO helixis_platform_governance_quorum_policy(policy_id,minimum_active_operators,updated_by_issuer,updated_by_subject) VALUES (true,1,$1,$2)",
      [owner.issuer, owner.subject],
    );
    const governanceHealth = await admin.query(
      "SELECT active_operator_count,minimum_active_operators,quorum_status,overdue_recertification_count FROM helixis_platform_governance_health",
    );
    assert.equal(governanceHealth.rows[0].minimum_active_operators,1);
    assert.equal(governanceHealth.rows[0].quorum_status,"AT_OR_ABOVE");
    assert.ok(governanceHealth.rows[0].overdue_recertification_count >= 1);
    const expiringRequestId = "00000000-0000-4000-8000-000000000025";
    const expiredRequestId = "00000000-0000-4000-8000-000000000026";
    await admin.query(
      "INSERT INTO helixis_platform_operator_recovery_requests(recovery_request_id,action,target_issuer,target_subject,requested_by_issuer,requested_by_subject,rationale,institutional_evidence_reference,institutional_evidence_sha256,created_at,expires_at) VALUES ($1,'ENROLL',$2,'expiring-target',$2,'governance-requester','Synthetic expiring request','vault://p67/expiring',$3,clock_timestamp()-INTERVAL '1 minute',clock_timestamp()+INTERVAL '30 minutes'),($4,'ENROLL',$2,'expired-target',$2,'governance-requester','Synthetic expired request','vault://p67/expired',$3,clock_timestamp()-INTERVAL '2 hours',clock_timestamp()-INTERVAL '1 minute')",
      [expiringRequestId, owner.issuer, "d".repeat(64), expiredRequestId],
    );
    const expiryCount = await admin.query("SELECT public.helixis_expire_pending_platform_operator_recovery_requests() AS expired_count");
    assert.equal(expiryCount.rows[0].expired_count,1);
    const expiredState = await admin.query(
      "SELECT status,resolved_at FROM helixis_platform_operator_recovery_requests WHERE recovery_request_id=$1",[expiredRequestId],
    );
    assert.equal(expiredState.rows[0].status,"EXPIRED");
    assert.ok(expiredState.rows[0].resolved_at);
    const expiryEvent = await admin.query(
      "SELECT event_type,actor_issuer FROM helixis_platform_operator_recovery_events WHERE recovery_request_id=$1 ORDER BY occurred_at DESC LIMIT 1",[expiredRequestId],
    );
    assert.equal(expiryEvent.rows[0].event_type,"EXPIRED");
    assert.equal(expiryEvent.rows[0].actor_issuer,"database-session");
    await assert.rejects(
      () => admin.query("UPDATE helixis_platform_operator_recovery_events SET rationale='tampered' WHERE recovery_request_id=$1",[expiredRequestId]),
      /immutable/i,
    );
    const alertRefresh = await admin.query("SELECT public.helixis_refresh_platform_governance_alerts(INTERVAL '1 hour') AS emitted_count");
    assert.ok(alertRefresh.rows[0].emitted_count >= 1);
    const firstAlertCount = await admin.query("SELECT count(*)::int AS count FROM helixis_platform_governance_alert_outbox");
    await admin.query("SELECT public.helixis_refresh_platform_governance_alerts(INTERVAL '1 hour')");
    const secondAlertCount = await admin.query("SELECT count(*)::int AS count FROM helixis_platform_governance_alert_outbox");
    assert.equal(secondAlertCount.rows[0].count,firstAlertCount.rows[0].count,"alert refresh must be idempotent");
    const outboxTypes = await admin.query("SELECT DISTINCT alert_type FROM helixis_platform_governance_alert_outbox");
    assert.ok(outboxTypes.rows.some((row)=>row.alert_type==="RECERTIFICATION_OVERDUE"));
    assert.ok(outboxTypes.rows.some((row)=>row.alert_type==="RECOVERY_REQUEST_EXPIRING"));
    assert.ok(outboxTypes.rows.some((row)=>row.alert_type==="RECOVERY_REQUEST_EXPIRED"));
    await assert.rejects(
      () => admin.query("UPDATE helixis_platform_governance_alert_outbox SET summary='tampered'"),
      /immutable/i,
    );
    await admin.query("UPDATE helixis_platform_operators SET status='SUSPENDED' WHERE status='ACTIVE'");
    await admin.query("UPDATE helixis_platform_governance_quorum_policy SET minimum_active_operators=2,updated_at=clock_timestamp() WHERE policy_id=TRUE");
    const belowQuorum = await admin.query("SELECT active_operator_count,minimum_active_operators,quorum_status FROM helixis_platform_governance_health");
    assert.equal(belowQuorum.rows[0].active_operator_count,0);
    assert.equal(belowQuorum.rows[0].quorum_status,"BELOW_THRESHOLD");
    await admin.query("SELECT public.helixis_refresh_platform_governance_alerts(INTERVAL '1 hour')");
    const quorumAlert = await admin.query(
      "SELECT count(*)::int AS count FROM helixis_platform_governance_alert_outbox WHERE alert_type='OPERATOR_QUORUM_BELOW_POLICY'",
    );
    assert.equal(quorumAlert.rows[0].count,1);
    const runtimeGovernancePrivileges = await appPool.query(
      "SELECT has_function_privilege(current_user,'public.helixis_expire_pending_platform_operator_recovery_requests()','EXECUTE') AS can_expire,"+
      "has_function_privilege(current_user,'public.helixis_refresh_platform_governance_alerts(interval)','EXECUTE') AS can_refresh,"+
      "has_table_privilege(current_user,'public.helixis_platform_governance_alert_outbox','SELECT') AS can_read_alerts,\n      has_function_privilege(current_user,'public.helixis_acknowledge_platform_governance_alert(uuid,text,text,text)','EXECUTE') AS can_acknowledge",
    );
    assert.equal(runtimeGovernancePrivileges.rows[0].can_expire,false);
    assert.equal(runtimeGovernancePrivileges.rows[0].can_refresh,false);
    assert.equal(runtimeGovernancePrivileges.rows[0].can_read_alerts,false);
    assert.equal(runtimeGovernancePrivileges.rows[0].can_acknowledge,false);

    const pending = await repository.findMembership({
      issuer: owner.issuer, subject: owner.subject, tenantId: "tenant-one",
    });
    assert.ok(pending);
    assert.equal(pending.organizationStatus, "PENDING_REVIEW");
    assert.equal(pending.membership.status, "ACTIVE");
    assert.equal((await resolveOrganizationAccess(owner, "tenant-one", undefined, repository, repository)).ok, false);
    await assert.rejects(() => repository.listOrganizationReviewQueue({ issuer: owner.issuer, subject: owner.subject }),
      (error) => error.message === "PLATFORM_PERMISSION_DENIED");
    const platformOperator = { issuer: "https://identity.example.test", subject: "platform-operator-1" };
    await admin.query("INSERT INTO helixis_platform_operators(issuer,subject,status) VALUES ($1,$2,'ACTIVE')",
      [platformOperator.issuer, platformOperator.subject]);
    const reviewQueue = await repository.listOrganizationReviewQueue(platformOperator);
    assert.ok(reviewQueue.some((item) => item.tenantId === "tenant-one" && item.reviewDecision === "PENDING"));
    assert.equal(await repository.reviewOrganization({ tenantId: "tenant-one", actorIssuer: platformOperator.issuer, actorSubject: platformOperator.subject,
      decision: "APPROVE", reason: "Synthetic institution verification passed." }), "UPDATED");
    const reviewAudit = await admin.query("SELECT event_type FROM helixis_platform_organization_review_events WHERE tenant_id='tenant-one'");
    assert.equal(reviewAudit.rows[0].event_type, "ORGANIZATION_APPROVED");
    assert.equal(await repository.reviewOrganization({ tenantId: "tenant-one", actorIssuer: platformOperator.issuer,
      actorSubject: platformOperator.subject, decision: "REJECT", reason: "Duplicate decision must be rejected." }), "INVALID_TRANSITION");
    const rejectedOrganization = await createOrganization({
      name: "Synthetic Partner", type: "PARTNER", tenantId: "tenant-two", ownerRoleId: "role-owner",
    }, owner, repository, now);
    assert.equal(rejectedOrganization.status,"PENDING_REVIEW");
    assert.equal(await repository.reviewOrganization({ tenantId: "tenant-two", actorIssuer: platformOperator.issuer, actorSubject: platformOperator.subject,
      decision: "REJECT", reason: "Synthetic verification evidence was insufficient." }), "UPDATED");
    const rejectedState = await repository.findMembership({
      issuer: owner.issuer, subject: owner.subject, tenantId: "tenant-two",
    });
    assert.equal(rejectedState.organizationStatus,"CLOSED");
    assert.equal((await repository.findOwnedOrganizationStatus({ tenantId:"tenant-two", issuer:owner.issuer, subject:owner.subject })).status,"CLOSED");
    const rejectedQueue = await repository.listOrganizationReviewQueue(platformOperator);
    assert.equal(rejectedQueue.some((item)=>item.tenantId==="tenant-two"),false);

    const reviewed = await repository.findMembership({
      issuer: owner.issuer, subject: owner.subject, tenantId: "tenant-one",
    });
    assert.equal(reviewed.organizationStatus, "ACTIVE");
    assert.equal((await repository.findOwnedOrganizationStatus({ tenantId:"tenant-one", issuer:owner.issuer, subject:owner.subject })).status,"ACTIVE");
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

    const adminInvite = await createOrganizationInvitation({
      invitationId: "invite-org-admin-1", email: "org-admin@example.test",
      roleIds: ["organization-admin"], facilityIds: ["facility-one"],
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    }, ownerWithFacilities.context, repository, now);
    const organizationAdmin = {
      issuer: "https://identity.example.test", subject: "org-admin-1",
      displayName: "Synthetic Organization Admin", email: "org-admin@example.test", emailVerified: true,
      authenticatedAt: new Date(Date.now() - 30000).toISOString(), expiresAt: expires,
    };
    const acceptedAdmin = await acceptOrganizationInvitation({
      tenantId: "tenant-one", token: adminInvite.token, acceptedAt: new Date().toISOString(),
    }, organizationAdmin, repository);
    const customRoleResult = await repository.createCustomRole({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId, actorIssuer: owner.issuer, actorSubject: owner.subject,
      roleId: "custom-encounter-reviewer", name: "Access auditor",
      permissions: ["organization.audit.read"],
    });
    assert.equal(customRoleResult, "CREATED");
    assert.equal(await repository.createCustomRole({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId, actorIssuer: owner.issuer, actorSubject: owner.subject,
      roleId: "custom-platform-admin", name: "Platform admin", permissions: ["platform.operations.manage"],
    }), "ROLE_INPUT_INVALID");
    const adminAccess = await resolveOrganizationAccess(
      organizationAdmin, "tenant-one", "facility-one", repository, repository,
    );
    assert.equal(adminAccess.ok, true);
    const customInvite = await createOrganizationInvitation({
      invitationId: "invite-custom-role", email: "custom-reviewer@example.test",
      roleIds: ["custom-encounter-reviewer"], facilityIds: ["facility-one"],
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    }, ownerWithFacilities.context, repository, new Date().toISOString());
    const customAccepted = await acceptOrganizationInvitation({
      tenantId: "tenant-one", token: customInvite.token, acceptedAt: new Date().toISOString(),
    }, {
      issuer: "https://identity.example.test", subject: "custom-reviewer",
      displayName: "Synthetic Custom Reviewer", email: "custom-reviewer@example.test", emailVerified: true,
      authenticatedAt: new Date(Date.now() - 30000).toISOString(), expiresAt: expires,
    }, repository);
    assert.equal(customAccepted.status, "ACTIVE");
    assert.deepEqual(customAccepted.roleIds, ["custom-encounter-reviewer"]);
    const customInvitationState = await admin.query(
      "SELECT status FROM helixis_organization_invitations WHERE tenant_id=$1 AND invitation_id=$2",
      ["tenant-one", customInvite.invitation.invitationId],
    );
    assert.equal(customInvitationState.rows[0].status, "ACCEPTED");
    assert.equal(await repository.retireCustomRole({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject, roleId: "custom-encounter-reviewer",
    }), "ROLE_IN_USE");
    assert.equal(await repository.updateCustomRole({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject,
      roleId: "custom-encounter-reviewer", name: "Access auditor v2",
      permissions: ["organization.audit.read"],
    }), "UPDATED");

    assert.equal(await repository.changeMembershipRoles({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject,
      targetMembershipId: customAccepted.membershipId, roleIds: ["auditor"],
    }), "UPDATED");
    const roleAuditEvents = await repository.listAccessEvents({ tenantId: "tenant-one", limit: 100 });
    assert.ok(roleAuditEvents.some((event) => event.eventType === "ROLE_CREATED" && event.targetRoleId === "custom-encounter-reviewer"));
    assert.ok(roleAuditEvents.some((event) => event.eventType === "MEMBERSHIP_ROLES_CHANGED" &&
      event.targetMembershipId === customAccepted.membershipId));
    assert.equal(await repository.retireCustomRole({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject, roleId: "custom-encounter-reviewer",
    }), "RETIRED");

    const inviteCreatedByAdmin = await createOrganizationInvitation({
      invitationId: "invite-created-by-admin", email: "new-clinician@example.test",
      roleIds: ["clinician"], facilityIds: ["facility-one"],
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    }, adminAccess.context, repository, new Date().toISOString());
    const scopeTargetInvite = await createOrganizationInvitation({
      invitationId: "invite-scope-target", email: "scope-target@example.test",
      roleIds: ["clinician"], facilityIds: ["facility-one"],
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    }, ownerWithFacilities.context, repository, new Date().toISOString());
    const scopeTarget = await acceptOrganizationInvitation({
      tenantId: "tenant-one", token: scopeTargetInvite.token, acceptedAt: new Date().toISOString(),
    }, {
      issuer: "https://identity.example.test", subject: "scope-target",
      displayName: "Synthetic Scope Target", email: "scope-target@example.test", emailVerified: true,
      authenticatedAt: new Date(Date.now() - 30000).toISOString(), expiresAt: expires,
    }, repository);
    const outOfScopeGrant = await repository.changeMembershipFacilities({
      tenantId: "tenant-one", actorMembershipId: adminAccess.context.membership.membershipId,
      actorIssuer: organizationAdmin.issuer, actorSubject: organizationAdmin.subject,
      targetMembershipId: scopeTarget.membershipId, grantFacilityIds: ["facility-two"], revokeFacilityIds: [],
    });
    assert.equal(outOfScopeGrant.status, "FACILITY_SCOPE_DENIED");
    assert.equal(await repository.changeMembershipStatus({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject,
      targetMembershipId: acceptedAdmin.membershipId, action: "SUSPEND",
    }), "UPDATED");
    const offboardedInvitation = await admin.query(
      "SELECT status FROM helixis_organization_invitations " +
      "WHERE tenant_id='tenant-one' AND invitation_id='invite-created-by-admin'",
    );
    assert.equal(offboardedInvitation.rows[0].status, "REVOKED");
    assert.equal((await resolveOrganizationAccess(
      organizationAdmin, "tenant-one", undefined, repository, repository,
    )).ok, false);
    await assert.rejects(
      () => acceptOrganizationInvitation({
        tenantId: "tenant-one", token: inviteCreatedByAdmin.token, acceptedAt: new Date().toISOString(),
      }, {
        issuer: "https://identity.example.test", subject: "replacement-user",
        displayName: "Synthetic Replacement", email: "new-clinician@example.test", emailVerified: true,
        authenticatedAt: new Date(Date.now() - 30000).toISOString(), expiresAt: expires,
      }, repository),
      (error) => error.code === "ALREADY_USED",
    );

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
    const listedInvitations = await repository.listInvitations({ tenantId: "tenant-one", limit: 20 });
    const listedPendingInvitation = listedInvitations.find((item) => item.invitationId === "invite-clinician-1");
    assert.ok(listedPendingInvitation);
    assert.equal(listedPendingInvitation.status, "PENDING");
    assert.deepEqual(listedPendingInvitation.roleIds, ["clinician"]);
    assert.deepEqual(listedPendingInvitation.facilityIds, ["facility-one"]);
    assert.equal(listedPendingInvitation.normalizedEmail, "clinician@example.test");
    assert.equal("tokenDigest" in listedPendingInvitation, false);
    const overview = await repository.getOrganizationOverview("tenant-one");
    assert.equal(overview.name, "Synthetic Hospital");
    assert.equal(overview.status, "ACTIVE");
    assert.deepEqual(overview.facilities.map((facility) => facility.facilityId).sort(), ["facility-one", "facility-two"]);
    const facilityCreatedEvents = await repository.listAccessEvents({ tenantId: "tenant-one", limit: 100 });
    assert.ok(facilityCreatedEvents.some((event) => event.eventType === "FACILITY_CREATED" && event.targetFacilityId === "facility-one"));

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

    const scopeUpdated = await repository.changeMembershipFacilities({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject,
      targetMembershipId: accepted.membershipId,
      grantFacilityIds: ["facility-two"], revokeFacilityIds: ["facility-one"],
    });
    assert.equal(scopeUpdated.status, "UPDATED");
    assert.deepEqual(scopeUpdated.addedFacilityIds, ["facility-two"]);
    assert.deepEqual(scopeUpdated.removedFacilityIds, ["facility-one"]);
    const reassigned = await repository.findMembership({
      issuer: clinician.issuer, subject: clinician.subject, tenantId: "tenant-one",
    });
    assert.deepEqual(reassigned.membership.facilityIds, ["facility-two"]);
    assert.equal((await authorizeClinicalWorkspace(
      clinician, "tenant-one", "facility-one", "clinical.patient_context.read",
      { memberships: repository, roles: repository },
    )).ok, false);
    assert.equal((await authorizeClinicalWorkspace(
      clinician, "tenant-one", "facility-two", "clinical.patient_context.read",
      { memberships: repository, roles: repository },
    )).ok, true);

    assert.equal(await repository.changeFacilityStatus({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject,
      facilityId: "facility-two", action: "SUSPEND",
    }), "UPDATED");
    assert.equal((await resolveOrganizationAccess(
      clinician, "tenant-one", "facility-two", repository, repository,
    )).ok, false);
    assert.deepEqual((await repository.findMembership({
      issuer: clinician.issuer, subject: clinician.subject, tenantId: "tenant-one",
    })).membership.facilityIds, ["facility-two"]);
    assert.equal(await repository.changeFacilityStatus({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject,
      facilityId: "facility-two", action: "REACTIVATE",
    }), "UPDATED");
    assert.equal((await resolveOrganizationAccess(
      clinician, "tenant-one", "facility-two", repository, repository,
    )).ok, true);
    assert.equal(await repository.changeFacilityStatus({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject,
      facilityId: "facility-two", action: "REACTIVATE",
    }), "INVALID_TRANSITION");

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
    const nonManagerScopeChange = await repository.changeMembershipFacilities({
      tenantId: "tenant-one", actorMembershipId: integrationOk.access.membership.membershipId,
      actorIssuer: integrator.issuer, actorSubject: integrator.subject,
      targetMembershipId: accepted.membershipId, grantFacilityIds: ["facility-one"], revokeFacilityIds: [],
    });
    assert.equal(nonManagerScopeChange.status, "PERMISSION_DENIED");
    const integrationClinical = await authorizeClinicalWorkspace(
      integrator, "tenant-one", "facility-one", "clinical.patient_context.read",
      { memberships: repository, roles: repository },
    );
    assert.equal(integrationClinical.ok, false);
    assert.equal(integrationClinical.reason, "PRODUCT_PERMISSION_DENIED");

    const secondOrganization = await createOrganization({
      name: "Synthetic Partner", type: "PARTNER", tenantId: "tenant-three", ownerRoleId: "role-owner",
    }, owner, repository, new Date().toISOString());
    assert.equal(secondOrganization.status, "PENDING_REVIEW");
    await admin.query("UPDATE helixis_organizations SET status='ACTIVE' WHERE tenant_id='tenant-three'");
    const secondMembership = await repository.findMembership({
      issuer: owner.issuer, subject: owner.subject, tenantId: "tenant-three",
    });
    assert.ok(secondMembership);
    assert.notEqual(secondMembership.membership.membershipId, ownerMembershipId);
    assert.equal((await repository.findMembership({
      issuer: clinician.issuer, subject: clinician.subject, tenantId: "tenant-three",
    })), null);

    const unscoped = await appPool.query("SELECT tenant_id FROM helixis_organizations");
    assert.deepEqual(unscoped.rows, []);
    const scopedToOtherTenant = await transaction(appPool, async (tx) => {
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)", ["tenant-three"]);
      return tx.query("SELECT tenant_id FROM helixis_organizations ORDER BY tenant_id");
    });
    assert.deepEqual(scopedToOtherTenant.rows.map((row) => row.tenant_id), ["tenant-three"]);
    const crossTenantMembership = await transaction(appPool, async (tx) => {
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)", ["tenant-three"]);
      return tx.query(
        "SELECT membership_id FROM helixis_organization_memberships " +
        "WHERE tenant_id='tenant-one' AND issuer=$1 AND subject=$2",
        [owner.issuer, owner.subject],
      );
    });
    assert.deepEqual(crossTenantMembership.rows, []);
    const revokeInvite = await createOrganizationInvitation({
      invitationId: "invite-revoke-1", email: "revoke@example.test",
      roleIds: ["clinician"], facilityIds: ["facility-one"],
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    }, ownerWithFacilities.context, repository, new Date().toISOString());
    assert.equal(await repository.revokeInvitation({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject, invitationId: revokeInvite.invitation.invitationId,
    }), "REVOKED");
    assert.equal(await repository.revokeInvitation({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject, invitationId: revokeInvite.invitation.invitationId,
    }), "ALREADY_USED");
    const revokedInvitation = (await repository.listInvitations({
      tenantId: "tenant-one", limit: 20,
    })).find((item) => item.invitationId === "invite-revoke-1");
    assert.equal(revokedInvitation.status, "REVOKED");
    await assert.rejects(
      () => acceptOrganizationInvitation({
        tenantId: "tenant-one", token: revokeInvite.token, acceptedAt: new Date().toISOString(),
      }, { ...clinician, subject: "clinician-pending-2", email: "revoke@example.test" }, repository),
      (error) => error.code === "ALREADY_USED",
    );

    const { randomUUID, createHash: hash } = require("node:crypto");
    const sessionExpires = new Date(Date.now() + 30 * 60 * 1000);
    const tokenExpires = new Date(Date.now() + 60 * 60 * 1000);
    const insertSyntheticSession = async (identity) => {
      const sessionRef = randomUUID();
      const digest = hash("sha256").update("synthetic-session-" + identity.subject, "utf8").digest("hex");
      const issuedAt = new Date().toISOString();
      await admin.query(
        "INSERT INTO helixis_web_sessions " +
        "(session_ref,session_token_digest,issuer,subject,display_name,email_verified,authenticated_at," +
        "token_expires_at,issued_at,expires_at,last_authenticated_at) " +
        "VALUES ($1,$2,$3,$4,$5,TRUE,$6,$7,$8,$9,$8)",
        [sessionRef, digest, identity.issuer, identity.subject, identity.displayName,
          identity.authenticatedAt, tokenExpires.toISOString(), issuedAt, sessionExpires.toISOString()],
      );
      return sessionRef;
    };
    await insertSyntheticSession(clinician);
    const suspended = await repository.changeMembershipStatus({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject,
      targetMembershipId: accepted.membershipId, action: "SUSPEND",
    });
    assert.equal(suspended, "UPDATED");
    assert.equal((await repository.findMembership({
      issuer: clinician.issuer, subject: clinician.subject, tenantId: "tenant-one",
    })).membership.status, "SUSPENDED");
    const revokedClinicianSession = await admin.query(
      "SELECT revoked_at FROM helixis_web_sessions WHERE issuer=$1 AND subject=$2",
      [clinician.issuer, clinician.subject],
    );
    assert.ok(revokedClinicianSession.rows[0].revoked_at);
    assert.equal(await repository.changeMembershipStatus({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject,
      targetMembershipId: accepted.membershipId, action: "REVOKE",
    }), "ALREADY_INACTIVE");
    assert.equal(await repository.changeMembershipStatus({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject,
      targetMembershipId: ownerMembershipId, action: "REVOKE",
    }), "SELF_CHANGE_DENIED");
    const protectedOwnerId = randomUUID();
    await admin.query(
      "INSERT INTO helixis_organization_memberships " +
      "(tenant_id,membership_id,issuer,subject,status,joined_at,created_at,updated_at) " +
      "VALUES ('tenant-one',$1,'https://identity.example.test','co-owner','ACTIVE',now(),now(),now())",
      [protectedOwnerId],
    );
    await admin.query(
      "INSERT INTO helixis_membership_roles (tenant_id,membership_id,role_id) VALUES ('tenant-one',$1,'role-owner')",
      [protectedOwnerId],
    );
    assert.equal(await repository.changeMembershipStatus({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject,
      targetMembershipId: protectedOwnerId, action: "REVOKE",
    }), "OWNER_CHANGE_DENIED");
    assert.equal(await repository.changeMembershipStatus({
      tenantId: "tenant-one", actorMembershipId: integrationOk.access.membership.membershipId,
      actorIssuer: integrator.issuer, actorSubject: integrator.subject,
      targetMembershipId: accepted.membershipId, action: "REVOKE",
    }), "PERMISSION_DENIED");

    const revokeSessionTarget = await insertSyntheticSession(integrator);
    assert.ok(revokeSessionTarget);
    assert.equal(await repository.changeMembershipStatus({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId,
      actorIssuer: owner.issuer, actorSubject: owner.subject,
      targetMembershipId: integrationOk.access.membership.membershipId, action: "REVOKE",
    }), "UPDATED");
    const revokedIntegratorSession = await admin.query(
      "SELECT revoked_at FROM helixis_web_sessions WHERE issuer=$1 AND subject=$2",
      [integrator.issuer, integrator.subject],
    );
    assert.ok(revokedIntegratorSession.rows[0].revoked_at);
    const listedMembers = await repository.listMemberships({ tenantId: "tenant-one", limit: 100 });
    assert.ok(listedMembers.some((member) =>
      member.membershipId === ownerMembershipId && member.status === "ACTIVE" && member.isOwner === true));
    assert.equal(listedMembers.find((member) => member.membershipId === accepted.membershipId).isOwner, false);
    assert.ok(listedMembers.some((member) => member.membershipId === accepted.membershipId && member.status === "SUSPENDED"));
    assert.ok(listedMembers.some((member) => member.membershipId === integrationOk.access.membership.membershipId && member.status === "REVOKED"));

    const firstEventPage = await repository.listAccessEvents({ tenantId: "tenant-one", limit: 2 });
    assert.equal(firstEventPage.length, 2);
    const secondEventPage = await repository.listAccessEvents({
      tenantId: "tenant-one", limit: 2,
      before: { occurredAt: firstEventPage[1].occurredAt, eventId: firstEventPage[1].eventId },
    });
    assert.ok(secondEventPage.every((event) =>
      !firstEventPage.some((previous) => previous.eventId === event.eventId)));

    const accessEvents = await repository.listAccessEvents({ tenantId: "tenant-one", limit: 100 });
    const eventTypes = accessEvents.map((event) => event.eventType);
    assert.ok(eventTypes.includes("INVITATION_CREATED"));
    assert.ok(eventTypes.includes("INVITATION_ACCEPTED"));
    assert.ok(eventTypes.includes("INVITATION_REVOKED"));
    assert.ok(eventTypes.includes("MEMBERSHIP_SUSPENDED"));
    assert.ok(eventTypes.includes("MEMBERSHIP_REVOKED"));
    assert.ok(eventTypes.includes("FACILITY_CREATED"));
    assert.ok(eventTypes.includes("FACILITY_SUSPENDED"));
    assert.ok(eventTypes.includes("FACILITY_REACTIVATED"));
    assert.ok(eventTypes.includes("MEMBERSHIP_FACILITIES_CHANGED"));
    const scopeAudit = accessEvents.find((event) => event.eventType === "MEMBERSHIP_FACILITIES_CHANGED");
    assert.deepEqual(scopeAudit.eventData.grantedFacilityIds, ["facility-two"]);
    assert.deepEqual(scopeAudit.eventData.revokedFacilityIds, ["facility-one"]);
    assert.ok(accessEvents.every((event) => event.actorIssuer && event.actorSubject && event.occurredAt));

    const noOwnerGrant = await appPool.query(
      "SELECT has_table_privilege(current_user,'helixis_organization_memberships','UPDATE') AS can_update_memberships," +
      "has_column_privilege(current_user,'helixis_organization_memberships','status','UPDATE') AS can_update_membership_status," +
      "has_table_privilege(current_user,'helixis_organization_facilities','UPDATE') AS can_update_facilities," +
      "has_column_privilege(current_user,'helixis_organization_facilities','status','UPDATE') AS can_update_facility_status," +
      "has_table_privilege(current_user,'helixis_membership_facilities','DELETE') AS can_delete_membership_facilities," +
      "has_table_privilege(current_user,'helixis_organization_access_events','DELETE') AS can_delete_audit",
    );
    assert.equal(noOwnerGrant.rows[0].can_update_memberships, false);
    assert.equal(noOwnerGrant.rows[0].can_update_membership_status, true);
    assert.equal(noOwnerGrant.rows[0].can_update_facilities, false);
    assert.equal(noOwnerGrant.rows[0].can_update_facility_status, true);
    assert.equal(noOwnerGrant.rows[0].can_delete_membership_facilities, true);
    assert.equal(noOwnerGrant.rows[0].can_delete_audit, false);
    await assert.rejects(
      () => appPool.query("UPDATE helixis_organization_access_events SET event_type='MEMBERSHIP_REVOKED'"),
      (error) => error.code === "42501" || error.code === "P0001",
    );
    const newOwner = {
      issuer: "https://identity.example.test", subject: "new-owner-1",
      displayName: "Synthetic New Owner", email: "new-owner@example.test", emailVerified: true,
      authenticatedAt: new Date(Date.now() - 30000).toISOString(), expiresAt: expires,
    };
    const newOwnerMembershipId = randomUUID();
    await admin.query("INSERT INTO helixis_organization_memberships(tenant_id,membership_id,issuer,subject,status,joined_at,created_at,updated_at) " +
      "VALUES ('tenant-one',$1,$2,$3,'ACTIVE',now(),now(),now())",
      [newOwnerMembershipId,newOwner.issuer,newOwner.subject]);
    await admin.query("INSERT INTO helixis_membership_roles(tenant_id,membership_id,role_id) VALUES ('tenant-one',$1,'clinician')",
      [newOwnerMembershipId]);
    const transfer = await repository.requestOwnershipTransfer({
      tenantId: "tenant-one", actorMembershipId: ownerMembershipId, actorIssuer: owner.issuer,
      actorSubject: owner.subject, targetMembershipId: newOwnerMembershipId,
    });
    assert.equal(transfer.status, "REQUESTED");
    assert.equal(await repository.acceptOwnershipTransfer({
      tenantId: "tenant-one", transferId: transfer.transferId,
      actorIssuer: newOwner.issuer, actorSubject: newOwner.subject,
    }), "ACCEPTED");
    const newOwnerAccess = await resolveOrganizationAccess(newOwner,"tenant-one",undefined,repository,repository);
    assert.equal(newOwnerAccess.ok,true);
    assert.equal(newOwnerAccess.context.permissions.has("organization.roles.manage"),true);
    const previousOwnerAccess = await resolveOrganizationAccess(owner,"tenant-one",undefined,repository,repository);
    assert.equal(previousOwnerAccess.ok,true);
    assert.equal(previousOwnerAccess.context.permissions.has("organization.roles.manage"),true);
    const ownerIdentity = await admin.query("SELECT owner_issuer,owner_subject FROM helixis_organizations WHERE tenant_id='tenant-one'");
    assert.equal(ownerIdentity.rows[0].owner_subject,"new-owner-1");
    const ownershipEvents = await repository.listAccessEvents({tenantId:"tenant-one",limit:100});
    assert.ok(ownershipEvents.some((event)=>event.eventType==="OWNERSHIP_TRANSFER_REQUESTED"));
    assert.ok(ownershipEvents.some((event)=>event.eventType==="OWNERSHIP_TRANSFER_ACCEPTED"));
    // Retry deduplication is owner-scoped and atomic even under concurrent calls.
    const {submitOrganizationRequest}=require("../.test-dist/lib/server/auth/organization-onboarding.js");
    const ownerBeta={...owner,authenticatedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+600000).toISOString()};
    const [first,replayed]=await Promise.all([submitOrganizationRequest({name:"Synthetic Beta Clinic",type:"HOSPITAL"},ownerBeta,repository),
      submitOrganizationRequest({name:" synthetic  beta clinic ",type:"HOSPITAL"},ownerBeta,repository)]);
    assert.equal(first.tenantId,replayed.tenantId);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM helixis_beta_onboarding_keys WHERE tenant_id=$1",[first.tenantId])).rows[0].n,1);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM helixis_organization_memberships WHERE tenant_id=$1",[first.tenantId])).rows[0].n,1);
    const different=await submitOrganizationRequest({name:"Synthetic Beta Clinic",type:"HOSPITAL"},{...ownerBeta,subject:"another-beta-owner"},repository);
    assert.notEqual(first.tenantId,different.tenantId);
    const {consumeBetaMutation,betaIdentityDigest,BETA_MUTATION_LIMITS}=require("../.test-dist/lib/server/auth/beta-mutation-limit.js");
    const quotaDb={transaction:work=>transaction(appPool,work)};
    const action="INVITATION_ACCEPT",limit=BETA_MUTATION_LIMITS[action].max,quotaIdentity={issuer:owner.issuer,subject:"synthetic-quota-test"};
    const attempts=await Promise.all(Array.from({length:limit+2},()=>consumeBetaMutation(quotaDb,quotaIdentity,action)));
    assert.equal(attempts.filter(x=>x.allowed).length,limit);
    assert.equal(attempts.filter(x=>!x.allowed).length,2);
    assert.equal((await consumeBetaMutation(quotaDb,{...quotaIdentity,subject:"independent-quota"},action)).allowed,true);
    await transaction(appPool,async tx=>{
      await tx.query("SELECT set_config('helixis.beta_identity_digest',$1,true)",[betaIdentityDigest(quotaIdentity)]);
      const counters=await tx.query("SELECT action,hits FROM helixis_beta_mutation_limits");
      assert.deepEqual(counters.rows,[{action,hits:limit}]);
      assert.equal((await tx.query("SELECT * FROM helixis_beta_onboarding_keys")).rows.length,0);
    });

  } finally {
    if (appPool) await appPool.end();
    await admin.query("DROP TABLE IF EXISTS " + tables + " CASCADE");
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_reject_beta_onboarding_key_mutation()");
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_expire_pending_platform_operator_recovery_requests()");
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_refresh_platform_governance_alerts(interval)");
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_acknowledge_platform_governance_alert(uuid,text,text,text)");
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_apply_institutionally_approved_operator_recovery(uuid,text)");
    const governanceExecutorExists = await admin.query("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'helixis_platform_governance_executor') AS present");
    if (governanceExecutorExists.rows[0].present) await admin.query("DROP OWNED BY helixis_platform_governance_executor");
    await admin.query("DROP ROLE IF EXISTS helixis_platform_governance_executor");
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_apply_approved_platform_operator_change(uuid,text)");
    await admin.query("DROP OWNED BY helixis_platform_operator_recovery_executor");
    await admin.query("DROP ROLE IF EXISTS helixis_platform_operator_recovery_executor");
    await admin.query("DROP OWNED BY helixis_platform_operator_executor");
    await admin.query("DROP ROLE IF EXISTS helixis_platform_operator_executor");
    const organizationRoleExists = await admin.query("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS present", [role]);
    if (organizationRoleExists.rows[0].present) await admin.query("DROP OWNED BY " + role);
    await admin.query("DROP ROLE IF EXISTS " + role);
    await admin.end();
  }
});
