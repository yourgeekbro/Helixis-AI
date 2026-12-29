const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const { Pool } = require("pg");
const {
  PostgresReviewDecisionRepository,
  IdempotencyKeyReuseError,
} = require("../.test-dist/lib/domain/clinical/postgres-review-repository.js");

const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;

test(
  "PostgreSQL enforces tenant RLS, append-only permissions, group supersession, and concurrent idempotency",
  { skip: !databaseUrl },
  async () => {
    const admin = new Pool({ connectionString: databaseUrl, max: 4 });
    const role = "helixis_app_" + process.pid;
    const password = randomBytes(24).toString("hex");
    const migration = fs.readFileSync("db/migrations/0001_review_decisions.sql", "utf8");
    let appPool;

    try {
      await admin.query(
        `CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`,
      );
      await admin.query(migration);
      await admin.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
      await admin.query(`GRANT SELECT, INSERT ON helixis_review_decisions TO ${role}`);

      const appUrl = new URL(databaseUrl);
      appUrl.username = role;
      appUrl.password = password;
      appPool = new Pool({ connectionString: appUrl.toString(), max: 8 });

      const roleMetadata = await admin.query(
        `SELECT r.rolsuper, r.rolbypassrls, c.relowner::regrole::text AS table_owner
           FROM pg_roles r
           CROSS JOIN pg_class c
          WHERE r.rolname = $1 AND c.relname = 'helixis_review_decisions'\n            AND c.relnamespace = 'public'::regnamespace`,
        [role],
      );
      assert.equal(roleMetadata.rows.length, 1);
      assert.equal(roleMetadata.rows[0].rolsuper, false);
      assert.equal(roleMetadata.rows[0].rolbypassrls, false);
      assert.notEqual(roleMetadata.rows[0].table_owner, role);

      const database = {
        async transaction(work) {
          const client = await appPool.connect();
          try {
            await client.query("BEGIN");
            const result = await work({
              query: async (sql, parameters = []) => {
                const response = await client.query(sql, parameters);
                return { rows: response.rows };
              },
            });
            await client.query("COMMIT");
            return result;
          } catch (error) {
            await client.query("ROLLBACK");
            throw error;
          } finally {
            client.release();
          }
        },
      };
      const repository = new PostgresReviewDecisionRepository(database);
      const firstDecision = {
        id: "decision-postgres-1",
        medicationDisplay: "Synthetic medication",
        outcome: "DEFERRED",
        actor: { id: "reviewer-1", displayName: "Synthetic reviewer", role: "CONSULTANT" },
        decidedAt: "2026-12-29T12:00:00.000Z",
        rationale: "Conflicting source assertions require follow-up.",
        referencedAssertionIds: ["assertion-a", "assertion-b"],
      };
      const firstInput = {
        tenantId: "tenant-alpha",
        medicationGroupKey: "medication:synthetic-a",
        idempotencyKey: "same-request",
        requestFingerprint: JSON.stringify({ actorId: "reviewer-1", outcome: "DEFERRED" }),
        decision: firstDecision,
      };

      const concurrent = await Promise.all([
        repository.appendIfAbsent(firstInput),
        repository.appendIfAbsent(firstInput),
      ]);
      assert.equal(concurrent.filter((item) => item.created).length, 1);
      assert.equal(concurrent.filter((item) => !item.created).length, 1);
      assert.equal(concurrent[0].decision.id, "decision-postgres-1");
      assert.equal(concurrent[1].decision.id, "decision-postgres-1");

      const secondDecision = {
        ...firstDecision,
        id: "decision-postgres-2",
        outcome: "ACCEPTED",
        supersedesDecisionId: "decision-postgres-1",
      };
      const superseding = await repository.appendIfAbsent({
        ...firstInput,
        idempotencyKey: "superseding-request",
        requestFingerprint: "second-fingerprint",
        decision: secondDecision,
      });
      assert.equal(superseding.created, true);
      assert.equal(superseding.decision.supersedesDecisionId, "decision-postgres-1");

      await assert.rejects(
        () => repository.appendIfAbsent({
          ...firstInput,
          medicationGroupKey: "medication:synthetic-b",
          idempotencyKey: "wrong-group-supersession",
          requestFingerprint: "third-fingerprint",
          decision: {
            ...firstDecision,
            id: "decision-postgres-3",
            supersedesDecisionId: "decision-postgres-1",
          },
        }),
        (error) => error.code === "23503",
      );

      async function queryAsTenant(tenantId, sql, parameters = []) {
        const client = await appPool.connect();
        try {
          await client.query("BEGIN");
          await client.query("SELECT set_config('helixis.tenant_id', $1, true)", [tenantId]);
          const result = await client.query(sql, parameters);
          await client.query("COMMIT");
          return result;
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
      }

      const alphaRows = await queryAsTenant(
        "tenant-alpha",
        "SELECT decision_id FROM helixis_review_decisions ORDER BY decision_id",
      );
      assert.equal(alphaRows.rows.length, 2);

      const betaRows = await queryAsTenant(
        "tenant-beta",
        "SELECT decision_id FROM helixis_review_decisions ORDER BY decision_id",
      );
      assert.equal(betaRows.rows.length, 0);

      await assert.rejects(
        () => queryAsTenant(
          "tenant-beta",
          `INSERT INTO helixis_review_decisions
            (tenant_id, decision_id, medication_group_key, idempotency_key,
             request_fingerprint, decision_data)
           VALUES ('tenant-alpha', 'cross-tenant-insert', 'group-x', 'cross-tenant-key',
                   'fingerprint', '{}'::jsonb)`,
        ),
        (error) => error.code === "42501",
      );

      await assert.rejects(
        () => appPool.query(
          "UPDATE helixis_review_decisions SET request_fingerprint = 'tampered' WHERE tenant_id = 'tenant-alpha'",
        ),
        (error) => error.code === "42501",
      );
      await assert.rejects(
        () => appPool.query(
          "DELETE FROM helixis_review_decisions WHERE tenant_id = 'tenant-alpha'",
        ),
        (error) => error.code === "42501",
      );
      await assert.rejects(
        () => appPool.query("TRUNCATE helixis_review_decisions"),
        (error) => error.code === "42501",
      );

      await assert.rejects(
        () => admin.query(
          "UPDATE helixis_review_decisions SET request_fingerprint = 'tampered' WHERE tenant_id = 'tenant-alpha'",
        ),
        (error) => error.code === "P0001" && /append-only/i.test(error.message),
      );
      await assert.rejects(
        () => admin.query(
          "DELETE FROM helixis_review_decisions WHERE tenant_id = 'tenant-alpha'",
        ),
        (error) => error.code === "P0001" && /append-only/i.test(error.message),
      );

      await assert.rejects(
        () => repository.appendIfAbsent({
          ...firstInput,
          requestFingerprint: "different-fingerprint",
          decision: { ...firstDecision, id: "decision-postgres-4" },
        }),
        IdempotencyKeyReuseError,
      );
    } finally {
      if (appPool) await appPool.end();
      await admin.query("DROP TABLE IF EXISTS helixis_review_decisions CASCADE");
      await admin.query("DROP FUNCTION IF EXISTS helixis_reject_review_decision_mutation() CASCADE");
      await admin.query(`DROP OWNED BY ${role}`);\n      await admin.query(`DROP ROLE IF EXISTS ${role}`);
      await admin.end();
    }
  },
);
