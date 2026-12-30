const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomBytes, createHash, createCipheriv, createDecipheriv } = require("node:crypto");
const { Pool } = require("pg");
const {
  PostgresOidcAuthorizationTransactionStore,
} = require("../.test-dist/lib/server/auth/postgres-oidc-transaction-store.js");
const {
  defineOidcTransactionStoreContract,
} = require("./helpers/oidc-transaction-store-contract.cjs");

const databaseUrl = process.env.HELIXIS_TEST_DATABASE_URL;

class EphemeralAesGcmTestCipher {
  constructor() {
    this.key = randomBytes(32);
    this.keyId = "ephemeral-ci-test-key";
  }
  async encrypt(plaintext, associatedData) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(Buffer.from(associatedData));
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return {
      keyId: this.keyId,
      nonce,
      authenticationTag: cipher.getAuthTag(),
      ciphertext,
    };
  }
  async decrypt(envelope, associatedData) {
    if (envelope.keyId !== this.keyId) throw new Error("unknown test key");
    const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(envelope.nonce));
    decipher.setAAD(Buffer.from(associatedData));
    decipher.setAuthTag(Buffer.from(envelope.authenticationTag));
    return Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext)),
      decipher.final(),
    ]).toString("utf8");
  }
}

function makeTransaction(overrides = {}) {
  const nonce = randomBytes(32).toString("base64url");
  return {
    stateDigest: randomBytes(32).toString("hex"),
    nonce,
    nonceDigest: createHash("sha256").update(nonce, "utf8").digest("hex"),
    pkceVerifier: randomBytes(32).toString("base64url"),
    redirectUri: "https://helixis.example.test/api/auth/oidc/callback",
    createdAt: "2026-12-29T12:00:00.000Z",
    expiresAt: "2026-12-29T12:05:00.000Z",
    ...overrides,
  };
}

test(
  "PostgreSQL OIDC transaction store satisfies one-time consume contract and protects stored payload",
  { skip: !databaseUrl },
  async (t) => {
    const admin = new Pool({ connectionString: databaseUrl, max: 4 });
    const role = "helixis_oidc_app_" + process.pid;
    const password = randomBytes(24).toString("hex");
    const migrations = [
      "db/migrations/0002_oidc_authorization_transactions.sql",
      "db/migrations/0027_oidc_transaction_schema_compatibility.sql",
    ].map((path) => fs.readFileSync(path, "utf8"));
    let appPool;

    try {
      await admin.query(
        `CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`,
      );
      for (const migration of migrations) await admin.query(migration);
      await admin.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
      await admin.query(
        `GRANT SELECT, INSERT, DELETE ON helixis_oidc_authorization_transactions TO ${role}`,
      );

      const appUrl = new URL(databaseUrl);
      appUrl.username = role;
      appUrl.password = password;
      appPool = new Pool({ connectionString: appUrl.toString(), max: 12 });

      const roleMetadata = await admin.query(
        `SELECT r.rolsuper, r.rolbypassrls, c.relowner::regrole::text AS table_owner
           FROM pg_roles r
           CROSS JOIN pg_class c
          WHERE r.rolname = $1
            AND c.relname = 'helixis_oidc_authorization_transactions'
            AND c.relnamespace = 'public'::regnamespace`,
        [role],
      );
      assert.equal(roleMetadata.rows.length, 1);
      assert.equal(roleMetadata.rows[0].rolsuper, false);
      assert.equal(roleMetadata.rows[0].rolbypassrls, false);
      assert.notEqual(roleMetadata.rows[0].table_owner, role);

      const cipher = new EphemeralAesGcmTestCipher();
      const store = new PostgresOidcAuthorizationTransactionStore(appPool, cipher);
      await defineOidcTransactionStoreContract({
        test: (name, fn) => t.test(name, fn),
        createStore: async () => store,
        makeTransaction,
      });

      const protectedTransaction = makeTransaction();
      await store.save(protectedTransaction);
      const stored = await admin.query(
        `SELECT encrypted_payload, encryption_key_id, nonce_digest, sealed_transaction, redirect_uri
           FROM helixis_oidc_authorization_transactions
          WHERE state_digest = $1`,
        [protectedTransaction.stateDigest],
      );
      assert.equal(stored.rows.length, 1);
      assert.equal(stored.rows[0].encryption_key_id, cipher.keyId);
      assert.equal(stored.rows[0].nonce_digest, null);
      assert.equal(stored.rows[0].sealed_transaction, null);
      assert.equal(stored.rows[0].redirect_uri, null);
      assert.equal(
        Buffer.from(stored.rows[0].encrypted_payload).includes(
          Buffer.from(protectedTransaction.pkceVerifier),
        ),
        false,
      );
      assert.equal(
        Buffer.from(stored.rows[0].encrypted_payload).includes(
          Buffer.from(protectedTransaction.nonce),
        ),
        false,
      );
      await assert.rejects(
        () => store.save(protectedTransaction),
        (error) => error.code === "23505",
      );

      const consumed = await store.consume(
        protectedTransaction.stateDigest,
        "2026-12-29T12:00:01.000Z",
      );
      assert.deepEqual(consumed, protectedTransaction);

      await assert.rejects(
        () => appPool.query(
          "UPDATE helixis_oidc_authorization_transactions SET encryption_key_id = 'tampered'",
        ),
        (error) => error.code === "42501",
      );
      await assert.rejects(
        () => appPool.query("TRUNCATE helixis_oidc_authorization_transactions"),
        (error) => error.code === "42501",
      );
    } finally {
      if (appPool) await appPool.end();
      await admin.query("DROP TABLE IF EXISTS helixis_oidc_authorization_transactions CASCADE");
      await admin.query(`DROP OWNED BY ${role}`);
      await admin.query(`DROP ROLE IF EXISTS ${role}`);
      await admin.end();
    }
  },
);
