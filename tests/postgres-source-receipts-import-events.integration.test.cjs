const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const { Pool } = require("pg");
const { decidePublisherCertification } = require("../.test-dist/lib/domain/integration/connector-certification.js");
const {
  authorizeInstitutionalConnection,
  transitionInstitutionalConnectionAuthorization,
} = require("../.test-dist/lib/domain/integration/connection-authorization.js");
const {
  PostgresIntegrationRegistryRepository,
} = require("../.test-dist/lib/domain/integration/postgres-integration-registry-repository.js");
const {
  PostgresInstitutionalConnectionAuthorizationRepository,
} = require("../.test-dist/lib/domain/integration/postgres-institutional-connection-authorization-repository.js");

const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;
const t0 = "2026-12-30T08:00:00.000Z";
const t1 = "2026-12-30T08:05:00.000Z";
const t2 = "2026-12-30T08:06:00.000Z";
const t3 = "2026-12-30T08:07:00.000Z";
const t4 = "2026-12-30T08:08:00.000Z";
const t5 = "2026-12-30T08:09:00.000Z";
const t6 = "2026-12-30T08:10:00.000Z";

const integrationActor = {
  actorRef: "integration-admin", tenantId: "tenant-one",
  organizationRefs: ["org-one"], facilityRefs: ["facility-one", "facility-two"],
  capabilities: ["INTEGRATION_MANAGE"],
};
const institutionActor = {
  actorRef: "hospital-approver", tenantId: "tenant-one",
  organizationRefs: ["org-one"], facilityRefs: ["facility-one", "facility-two"],
  capabilities: ["INSTITUTION_CONNECTION_AUTHORIZE", "INSTITUTION_CONNECTION_MANAGE"],
};
const manifest = {
  schemaVersion: "1.0", publisherRef: "publisher-one", integrationRef: "ehr-connector",
  connectorVersion: "1.2.0", artifactDigest: "sha256:" + "a".repeat(64),
  sourceCommit: "b".repeat(40), displayName: "Synthetic FHIR connector",
  description: "Metadata-only authorization integration fixture.",
  declaredAt: "2026-12-01T00:00:00.000Z",
  capabilities: [{
    capabilityId: "fhir.patient.read", protocol: "FHIR_R4", interaction: "PULL",
    dataDirection: "SOURCE_TO_HELIXIS", resourceTypes: ["Patient", "MedicationRequest"],
    scopes: ["patient/Patient.read", "patient/MedicationRequest.read"],
    authMethods: ["SMART_ON_FHIR", "OAUTH2"], dataClasses: ["CLINICAL_DATA", "IDENTITY_DATA"],
    supportsIncrementalSync: true, supportsDeletionEvents: false,
  }],
};
const certification = decidePublisherCertification(manifest, {
  submissionId: "sub-p74", publisherRef: "publisher-one", integrationRef: "ehr-connector",
  connectorVersion: "1.2.0", artifactDigest: manifest.artifactDigest,
  manifestDigest: "sha256:" + "c".repeat(64),
  requestedCapabilityIds: ["fhir.patient.read"], submittedAt: "2026-12-10T00:00:00.000Z",
}, {
  certificationId: "cert-p74", status: "CERTIFIED",
  certifiedCapabilityIds: ["fhir.patient.read"], evidenceRef: "synthetic-platform-certification",
  expiresAt: "2027-12-01T00:00:00.000Z", reason: "Synthetic P74 certification fixture.",
}, {
  reviewerRef: "platform-reviewer", capabilities: ["PUBLISHER_CERTIFICATION_REVIEW"],
}, t0);

function registration(registrationId = "registration-p74") {
  return {
    registrationId, tenantId: "tenant-one", organizationRef: "org-one",
    facilityRefs: ["facility-one", "facility-two"], publisherRef: "publisher-one",
    integrationRef: "ehr-connector", connectorVersion: "1.2.0",
    environment: "SANDBOX", state: "REGISTERED", stateVersion: 1,
    createdAt: t0, updatedAt: t0,
  };
}
function authorizationRequest(authorizationId = "authorization-p74", overrides = {}) {
  return {
    authorizationId, tenantId: "tenant-one", organizationRef: "org-one",
    facilityRefs: ["facility-one", "facility-two"], publisherRef: "publisher-one",
    integrationRef: "ehr-connector", connectorVersion: "1.2.0",
    artifactDigest: manifest.artifactDigest,
    capabilityGrants: [{
      capabilityId: "fhir.patient.read", scopes: ["patient/Patient.read"],
      resourceTypes: ["Patient"], authMethods: ["SMART_ON_FHIR"],
    }],
    credentialReference: {
      provider: "SECRET_MANAGER",
      reference: "secretmanager://hospital/ehr/credential",
      versionRef: "versions/3",
    },
    effectiveAt: t0, expiresAt: "2027-06-01T00:00:00.000Z",
    evidenceRef: "synthetic-hospital-approval",
    reason: "Synthetic approval for read-only connector metadata.",
    ...overrides,
  };
}
function command(action, version, key) {
  return { action, expectedStateVersion: version, idempotencyKey: key,
    reason: "Synthetic institutional connection review." };
}

test("PostgreSQL institutional connection authorization is tenant-isolated, append-only and lifecycle-controlled", {
  skip: !databaseUrl,
}, async () => {
  const admin = new Pool({ connectionString: databaseUrl, max: 8 });
  const role = "helixis_institution_auth_" + process.pid;
  const password = randomBytes(24).toString("hex");
  let appPool;

  async function transaction(pool, work) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const value = await work({
        async query(sql, parameters = []) {
          const result = await client.query(sql, parameters);
          return { rows: result.rows };
        },
      });
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  try {
    await admin.query(
      "CREATE ROLE " + role + " LOGIN PASSWORD '" + password +
      "' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS",
    );
    await admin.query(fs.readFileSync("db/migrations/0024_durable_integration_onboarding_registry.sql", "utf8"));
    await admin.query(fs.readFileSync("db/migrations/0025_institutional_connection_authorization_persistence.sql", "utf8"));
    await admin.query("GRANT USAGE ON SCHEMA public TO " + role);
    await admin.query(
      "GRANT SELECT,INSERT ON public.helixis_integration_registrations," +
      "public.helixis_integration_lifecycle_events TO " + role,
    );
    await admin.query(
      "GRANT SELECT,INSERT ON public.helixis_institution_connection_authorizations," +
      "public.helixis_institution_connection_authorization_capabilities," +
      "public.helixis_institution_connection_authorization_events TO " + role,
    );

    const url = new URL(databaseUrl);
    url.username = role;
    url.password = password;
    appPool = new Pool({ connectionString: url.toString(), max: 8 });
    const database = { transaction: (work) => transaction(appPool, work) };
    const registrationRepository = new PostgresIntegrationRegistryRepository(database);
    const authorizationRepository = new PostgresInstitutionalConnectionAuthorizationRepository(database);

    const initialRegistration = registration();
    assert.equal(await registrationRepository.create({
      registration: initialRegistration, actor: integrationActor,
      idempotencyKey: "register-p74",
      reason: "Create synthetic registration for P74 authorization testing.",
    }), "APPENDED");

    const authorization = authorizeInstitutionalConnection(
      manifest, certification, authorizationRequest(), institutionActor, t1,
    );
    assert.equal(authorization.stateVersion, 1);
    assert.equal(await authorizationRepository.create({
      authorization, registrationId: initialRegistration.registrationId,
      actor: institutionActor, idempotencyKey: "authorize-p74",
    }), "APPENDED");
    assert.equal(await authorizationRepository.create({
      authorization, registrationId: initialRegistration.registrationId,
      actor: institutionActor, idempotencyKey: "authorize-p74",
    }), "ALREADY_RECORDED");

    const loaded = await authorizationRepository.get("authorization-p74", "tenant-one", t2);
    assert.equal(loaded.status, "AUTHORIZED");
    assert.equal(loaded.stateVersion, 1);
    assert.equal(loaded.artifactDigest, manifest.artifactDigest);
    assert.deepEqual(loaded.facilityRefs, ["facility-one", "facility-two"]);
    assert.deepEqual(loaded.capabilityGrants[0].scopes, ["patient/Patient.read"]);
    assert.equal(loaded.credentialReference.reference, "secretmanager://hospital/ehr/credential");
    assert.equal(await authorizationRepository.get("authorization-p74", "tenant-two", t2), null);

    const duplicateAuthorization = authorizeInstitutionalConnection(
      manifest, certification, authorizationRequest("authorization-duplicate"),
      institutionActor, t2,
    );
    await assert.rejects(
      () => authorizationRepository.create({
        authorization: duplicateAuthorization,
        registrationId: initialRegistration.registrationId,
        actor: institutionActor,
        idempotencyKey: "authorize-duplicate",
      }),
      (error) => error.code === "P0001" &&
        /unexpired institutional authorization already exists/i.test(error.message),
    );

    const { PostgresSourceReceiptImportEventRepository } =
      require("../.test-dist/lib/domain/integration/postgres-source-receipt-import-event-repository.js");
    const { sourceReceiptFingerprint, importEventFingerprint } =
      require("../.test-dist/lib/domain/integration/source-receipt-fingerprints.js");
    const sourceRepo = new PostgresSourceReceiptImportEventRepository(database);
    await admin.query(fs.readFileSync("db/migrations/0026_durable_source_receipts_import_events.sql", "utf8"));
    await admin.query("GRANT SELECT,INSERT ON public.helixis_source_receipts,public.helixis_import_events TO " + role);
    const receipt = {
      schemaVersion:"1.0",receiptId:"receipt-p77",importId:"import-p77",tenantId:"tenant-one",
      integrationRegistrationId:initialRegistration.registrationId,connectionAuthorizationId:"authorization-p74",
      publisherRef:"publisher-one",integrationRef:"ehr-connector",connectorVersion:"1.2.0",
      artifactDigest:manifest.artifactDigest,sourceSystemRef:"synthetic-source",sourceInstanceRef:"synthetic-instance",
      sourceRecordRef:"synthetic-record-1",sourceRecordVersion:"v1",payloadDigest:"sha256:"+"d".repeat(64),
      payloadMediaType:"application/fhir+json",receivedAt:"2026-12-30T08:06:30.000Z",
      coverage:{retrievalMode:"INCREMENTAL",completeness:"PARTIAL",limitationCodes:["SYNTHETIC_FIXTURE"]},
      idempotencyKey:"receipt-once",receiptFingerprint:"",
    };
    receipt.receiptFingerprint=sourceReceiptFingerprint(receipt);
    assert.equal(await sourceRepo.appendReceipt(receipt),"APPENDED");
    assert.equal(await sourceRepo.appendReceipt(receipt),"ALREADY_RECORDED");
    assert.deepEqual(await sourceRepo.getReceipt("tenant-one","receipt-p77"),receipt);
    assert.equal(await sourceRepo.getReceipt("tenant-two","receipt-p77"),null);
    const firstEvent={schemaVersion:"1.0",eventId:"import-p77:1",tenantId:"tenant-one",importId:"import-p77",
      receiptId:"receipt-p77",sequence:1,eventType:"RECEIPT_RECORDED",occurredAt:"2026-12-30T08:06:31.000Z",
      idempotencyKey:"event-received",previousEventId:null,eventFingerprint:""};
    firstEvent.eventFingerprint=importEventFingerprint(firstEvent);
    assert.equal(await sourceRepo.appendEvent(firstEvent,0),"APPENDED");
    assert.equal(await sourceRepo.appendEvent(firstEvent,0),"ALREADY_RECORDED");
    const validatedEvent={schemaVersion:"1.0",eventId:"import-p77:2",tenantId:"tenant-one",importId:"import-p77",
      receiptId:"receipt-p77",sequence:2,eventType:"TRANSPORT_VALIDATION_PASSED",occurredAt:"2026-12-30T08:06:32.000Z",
      idempotencyKey:"event-validated",previousEventId:"import-p77:1",validationReportRef:"synthetic-report",eventFingerprint:""};
    validatedEvent.eventFingerprint=importEventFingerprint(validatedEvent);
    assert.equal(await sourceRepo.appendEvent(validatedEvent,1),"APPENDED");
    const committedEvent={schemaVersion:"1.0",eventId:"import-p77:3",tenantId:"tenant-one",importId:"import-p77",
      receiptId:"receipt-p77",sequence:3,eventType:"IMPORT_COMMITTED",occurredAt:"2026-12-30T08:06:33.000Z",
      idempotencyKey:"event-committed",previousEventId:"import-p77:2",eventFingerprint:""};
    committedEvent.eventFingerprint=importEventFingerprint(committedEvent);
    assert.equal(await sourceRepo.appendEvent(committedEvent,2),"APPENDED");
    assert.deepEqual((await sourceRepo.listEvents("tenant-one","import-p77")).map(e=>e.eventType),
      ["RECEIPT_RECORDED","TRANSPORT_VALIDATION_PASSED","IMPORT_COMMITTED"]);
    const conflictingReplay={...committedEvent,eventId:"replay-conflict",eventFingerprint:""};
    conflictingReplay.eventFingerprint=importEventFingerprint(conflictingReplay);
    await assert.rejects(()=>sourceRepo.appendEvent(conflictingReplay,2),/IDEMPOTENCY_CONFLICT/);
    await assert.rejects(()=>sourceRepo.appendEvent({...committedEvent,eventId:"broken-chain",sequence:4,
      idempotencyKey:"broken-chain",previousEventId:"not-the-last-event",eventFingerprint:""},3),/EVENT_FINGERPRINT_INVALID/);
    await assert.rejects(()=>appPool.query("UPDATE public.helixis_source_receipts SET source_record_version='tampered'"),
      error=>error.code==="42501");
    await assert.rejects(()=>admin.query("DELETE FROM public.helixis_import_events"),
      error=>error.code==="P0001" && /append-only/i.test(error.message));
    const unscopedReceipts=await appPool.query("SELECT receipt_id FROM public.helixis_source_receipts");
    assert.deepEqual(unscopedReceipts.rows,[]);

    const suspended = transitionInstitutionalConnectionAuthorization(
      loaded, command("SUSPEND", 1, "suspend-p74"), institutionActor, t3,
    );
    const suspendInput = {
      tenantId: "tenant-one", registrationId: initialRegistration.registrationId,
      authorizationId: "authorization-p74", expectedStateVersion: 1,
      idempotencyKey: "suspend-p74", actor: institutionActor, result: suspended,
    };
    assert.equal(await authorizationRepository.transition(suspendInput), "APPENDED");
    assert.equal(await authorizationRepository.transition(suspendInput), "ALREADY_RECORDED");

    const suspendedRead = await authorizationRepository.get("authorization-p74", "tenant-one", t4);
    assert.equal(suspendedRead.status, "SUSPENDED");
    assert.equal(suspendedRead.stateVersion, 2);

    const staleTransition = transitionInstitutionalConnectionAuthorization(
      loaded, command("SUSPEND", 1, "stale-suspend"), institutionActor, t4,
    );
    await assert.rejects(
      () => authorizationRepository.transition({
        ...suspendInput, idempotencyKey: "stale-suspend", result: staleTransition,
      }),
      /VERSION_CONFLICT/,
    );

    const resumed = transitionInstitutionalConnectionAuthorization(
      suspendedRead, command("RESUME", 2, "resume-p74"), institutionActor, t5,
    );
    assert.equal(await authorizationRepository.transition({
      ...suspendInput, expectedStateVersion: 2,
      idempotencyKey: "resume-p74", result: resumed,
    }), "APPENDED");

    const resumedRead = await authorizationRepository.get("authorization-p74", "tenant-one", t6);
    assert.equal(resumedRead.status, "AUTHORIZED");
    assert.equal(resumedRead.stateVersion, 3);

    const revoked = transitionInstitutionalConnectionAuthorization(
      resumedRead, command("REVOKE", 3, "revoke-p74"),
      institutionActor, "2026-12-30T08:11:00.000Z",
    );
    assert.equal(await authorizationRepository.transition({
      ...suspendInput, expectedStateVersion: 3,
      idempotencyKey: "revoke-p74", result: revoked,
    }), "APPENDED");
    assert.equal((await authorizationRepository.get(
      "authorization-p74", "tenant-one", "2026-12-30T08:12:00.000Z",
    )).status, "REVOKED");

    const events = await authorizationRepository.listEvents("authorization-p74", "tenant-one");
    assert.deepEqual(events.map((event) => event.action), ["AUTHORIZE","SUSPEND","RESUME","REVOKE"]);
    assert.deepEqual(events.map((event) => event.stateVersion), [1,2,3,4]);
    assert.equal(events[0].fromStatus, null);
    assert.equal(events[0].actorRef, "hospital-approver");

    const unscoped = await appPool.query(
      "SELECT authorization_id FROM public.helixis_institution_connection_authorizations",
    );
    assert.deepEqual(unscoped.rows, []);
    await assert.rejects(
      () => appPool.query("UPDATE public.helixis_institution_connection_authorizations SET reason='changed'"),
      (error) => error.code === "42501",
    );
    await assert.rejects(
      () => appPool.query("DELETE FROM public.helixis_institution_connection_authorization_events"),
      (error) => error.code === "42501",
    );
    await assert.rejects(
      () => admin.query("UPDATE public.helixis_institution_connection_authorizations SET reason='changed'"),
      (error) => error.code === "P0001" && /append-only/i.test(error.message),
    );
    await assert.rejects(
      () => admin.query("DELETE FROM public.helixis_institution_connection_authorization_capabilities"),
      (error) => error.code === "P0001" && /append-only/i.test(error.message),
    );
    await assert.rejects(
      () => transaction(admin, async (tx) => {
        await tx.query("SELECT set_config('helixis.tenant_id',$1,true)", ["tenant-one"]);
        return tx.query(
          "INSERT INTO public.helixis_institution_connection_authorization_capabilities " +
          "(tenant_id,authorization_id,capability_id,scopes,resource_types,auth_methods) " +
          "VALUES ($1,$2,'late.admin.scope',ARRAY['*'],ARRAY['*'],ARRAY['OAUTH2'])",
          ["tenant-one", "authorization-p74"],
        );
      }),
      (error) => error.code === "P0001" && /sealed after initial authorization/i.test(error.message),
    );
  } finally {
    if (appPool) await appPool.end();
    await admin.query("DROP TABLE IF EXISTS public.helixis_import_events,public.helixis_source_receipts CASCADE");
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_validate_import_event() CASCADE");
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_validate_source_receipt() CASCADE");
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_reject_source_import_mutation() CASCADE");
    await admin.query(
      "DROP TABLE IF EXISTS public.helixis_institution_connection_authorization_events," +
      "public.helixis_institution_connection_authorization_capabilities," +
      "public.helixis_institution_connection_authorizations CASCADE",
    );
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_validate_institution_connection_authorization_event() CASCADE");
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_validate_institution_connection_authorization_capability() CASCADE");
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_validate_institution_connection_authorization() CASCADE");
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_reject_institution_connection_authorization_mutation() CASCADE");
    await admin.query(
      "DROP TABLE IF EXISTS public.helixis_integration_lifecycle_events," +
      "public.helixis_integration_registrations CASCADE",
    );
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_validate_integration_lifecycle_event() CASCADE");
    await admin.query("DROP FUNCTION IF EXISTS public.helixis_reject_integration_registry_mutation() CASCADE");
    await admin.query("DROP OWNED BY " + role);
    await admin.query("DROP ROLE IF EXISTS " + role);
    await admin.end();
  }
});
