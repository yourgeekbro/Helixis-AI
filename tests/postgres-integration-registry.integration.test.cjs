const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const { Pool } = require("pg");
const {
  PostgresIntegrationRegistryRepository,
} = require("../.test-dist/lib/domain/integration/postgres-integration-registry-repository.js");
const {
  transitionIntegrationRegistration,
} = require("../.test-dist/lib/domain/integration/integration-registry.js");

const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;
const now = "2026-12-30T08:00:00.000Z";
const later = "2026-12-30T08:01:00.000Z";

function registration(overrides = {}) {
  return {
    registrationId: "registry-1",
    tenantId: "tenant-one",
    organizationRef: "org-one",
    facilityRefs: ["facility-one", "facility-two"],
    publisherRef: "publisher-one",
    integrationRef: "ehr-connector",
    connectorVersion: "1.2.0",
    environment: "SANDBOX",
    state: "REGISTERED",
    stateVersion: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}
const actor = (overrides = {}) => ({
  actorRef: "integration-admin-one",
  tenantId: "tenant-one",
  organizationRefs: ["org-one"],
  facilityRefs: ["facility-one", "facility-two"],
  capabilities: ["INTEGRATION_MANAGE"],
  ...overrides,
});

test("PostgreSQL integration registry is tenant-isolated, append-only and idempotent", {
  skip: !databaseUrl,
}, async () => {
  const admin = new Pool({ connectionString: databaseUrl, max: 5 });
  const role = "helixis_integration_registry_" + process.pid;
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
      "CREATE ROLE " + role +
      " LOGIN PASSWORD '" + password +
      "' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS",
    );
    await admin.query(fs.readFileSync(
      "db/migrations/0024_durable_integration_onboarding_registry.sql", "utf8",
    ));
    await admin.query("GRANT USAGE ON SCHEMA public TO " + role);
    await admin.query(
      "GRANT SELECT,INSERT ON public.helixis_integration_registrations," +
      "public.helixis_integration_lifecycle_events TO " + role,
    );

    const url = new URL(databaseUrl);
    url.username = role;
    url.password = password;
    appPool = new Pool({ connectionString: url.toString(), max: 5 });
    const database = { transaction: (work) => transaction(appPool, work) };
    const repository = new PostgresIntegrationRegistryRepository(database);

    const initial = registration();
    const createInput = {
      registration: initial,
      actor: actor(),
      idempotencyKey: "register-one",
      reason: "Register synthetic sandbox connector",
    };
    assert.equal(await repository.create(createInput), "APPENDED");
    assert.equal(await repository.create(createInput), "ALREADY_RECORDED");

    const current = await repository.get("registry-1", "tenant-one");
    assert.deepEqual(current, initial);
    assert.equal(await repository.get("registry-1", "tenant-two"), null);

    const transition = transitionIntegrationRegistration(
      current,
      {
        action: "ACTIVATE",
        expectedStateVersion: 1,
        idempotencyKey: "activate-one",
        reason: "Enable isolated synthetic sandbox registration",
      },
      actor(),
      later,
    );
    const transitionInput = {
      tenantId: "tenant-one",
      registrationId: "registry-1",
      expectedStateVersion: 1,
      idempotencyKey: "activate-one",
      result: transition,
    };
    assert.equal(await repository.transition(transitionInput), "APPENDED");
    assert.equal(await repository.transition(transitionInput), "ALREADY_RECORDED");

    const active = await repository.get("registry-1", "tenant-one");
    assert.equal(active.state, "ACTIVE");
    assert.equal(active.stateVersion, 2);
    assert.equal(active.updatedAt, later);
    assert.equal(current.state, "REGISTERED");

    await assert.rejects(
      () => repository.create({
        ...createInput,
        idempotencyKey: "different-key",
      }),
      /INTEGRATION_REGISTRATION_ALREADY_EXISTS/,
    );

    const changedReplay = {
      ...transitionInput,
      result: {
        ...transition,
        event: { ...transition.event, reason: "different reason" },
      },
    };
    await assert.rejects(
      () => repository.transition(changedReplay),
      /INTEGRATION_REGISTRY_IDEMPOTENCY_CONFLICT/,
    );

    const stale = transitionIntegrationRegistration(
      current,
      {
        action: "ACTIVATE",
        expectedStateVersion: 1,
        idempotencyKey: "stale-activation",
        reason: "Stale version must fail",
      },
      actor(),
      later,
    );
    await assert.rejects(
      () => repository.transition({
        ...transitionInput,
        idempotencyKey: "stale-activation",
        result: stale,
      }),
      /INTEGRATION_REGISTRY_VERSION_CONFLICT/,
    );

    const eventRows = await transaction(appPool, async (tx) => {
      await tx.query("SELECT set_config('helixis.tenant_id',$1,true)", ["tenant-one"]);
      return tx.query(
        "SELECT event_type,state_version FROM public.helixis_integration_lifecycle_events " +
        "WHERE tenant_id=$1 AND registration_id=$2 ORDER BY state_version",
        ["tenant-one", "registry-1"],
      );
    });
    assert.deepEqual(eventRows.rows.map((row) => [row.event_type, row.state_version]), [
      ["REGISTERED", 1],
      ["ACTIVATE", 2],
    ]);

    const unscoped = await appPool.query(
      "SELECT registration_id FROM public.helixis_integration_registrations",
    );
    assert.deepEqual(unscoped.rows, []);
    await assert.rejects(
      () => appPool.query(
        "INSERT INTO public.helixis_integration_registrations " +
        "(tenant_id,registration_id,organization_ref,facility_refs,publisher_ref,integration_ref," +
        "connector_version,environment,created_at) VALUES " +
        "('tenant-two','cross-tenant','org-two',ARRAY['facility-two'],'publisher-one'," +
        "'ehr-connector','1.2.0','SANDBOX',$1)",
        [now],
      ),
      (error) => error.code === "42501",
    );
    await assert.rejects(
      () => appPool.query(
        "UPDATE public.helixis_integration_registrations SET connector_version='9.9.9'",
      ),
      (error) => error.code === "42501",
    );
    await assert.rejects(
      () => appPool.query(
        "DELETE FROM public.helixis_integration_lifecycle_events",
      ),
      (error) => error.code === "42501",
    );
    await assert.rejects(
      () => admin.query(
        "UPDATE public.helixis_integration_registrations SET connector_version='9.9.9'",
      ),
      (error) => error.code === "P0001" && /append-only/i.test(error.message),
    );
    await assert.rejects(
      () => admin.query(
        "DELETE FROM public.helixis_integration_lifecycle_events",
      ),
      (error) => error.code === "P0001" && /append-only/i.test(error.message),
    );

    const production = registration({
      registrationId: "production-registry",
      environment: "PRODUCTION",
    });
    assert.equal(await repository.create({
      registration: production,
      actor: actor(),
      idempotencyKey: "register-production",
      reason: "Record pending production onboarding metadata only",
    }), "APPENDED");
    const productionTransition = transitionIntegrationRegistration(
      production,
      {
        action: "ACTIVATE",
        expectedStateVersion: 1,
        idempotencyKey: "activate-production",
        reason: "This must remain blocked by operational release gates",
      },
      actor(),
      later,
      {
        status: "CERTIFIED",
        publisherRef: "publisher-one",
        integrationRef: "ehr-connector",
        connectorVersion: "1.2.0",
        evidenceRef: "synthetic-certification-evidence",
        expiresAt: "2027-12-01T00:00:00.000Z",
      },
      {
        status: "AUTHORIZED",
        tenantId: "tenant-one",
        organizationRef: "org-one",
        facilityRefs: ["facility-one", "facility-two"],
        integrationRef: "ehr-connector",
        connectorVersion: "1.2.0",
        evidenceRef: "synthetic-authorization-evidence",
        expiresAt: "2027-12-01T00:00:00.000Z",
      },
    );
    await assert.rejects(
      () => repository.transition({
        tenantId: "tenant-one",
        registrationId: "production-registry",
        expectedStateVersion: 1,
        idempotencyKey: "activate-production",
        result: productionTransition,
      }),
      (error) => error.code === "P0001" &&
        /production activation blocked pending P74-P78 operational gates/i.test(error.message),
    );
  } finally {
    if (appPool) await appPool.end();
    await admin.query(
      "DROP TABLE IF EXISTS public.helixis_integration_lifecycle_events," +
      "public.helixis_integration_registrations CASCADE",
    );
    await admin.query(
      "DROP FUNCTION IF EXISTS public.helixis_validate_integration_lifecycle_event() CASCADE",
    );
    await admin.query(
      "DROP FUNCTION IF EXISTS public.helixis_reject_integration_registry_mutation() CASCADE",
    );
    await admin.query("DROP OWNED BY " + role);
    await admin.query("DROP ROLE IF EXISTS " + role);
    await admin.end();
  }
});
