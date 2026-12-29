import { Pool } from "pg";
import { loadOidcRuntimeConfiguration } from "./oidc-runtime-config";
import {
  Aes256GcmTransactionProtector, PostgresAuthRepository,
  type AuthTransactionalDatabase,
} from "./postgres-auth-repository";

let pool: Pool | undefined;

function getPool(connectionString: string): Pool {
  if (!pool) {
    const parsed = new URL(connectionString);
    const local = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname);
    pool = new Pool({
      connectionString,
      max: 8,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      ...(local && process.env.NODE_ENV !== "production"
        ? { ssl: false }
        : { ssl: { rejectUnauthorized: true } }),
    });
  }
  return pool;
}

/** Provider-neutral OIDC settings; issuer/client settings are still institution supplied. */
export function getOidcRuntime() {
  return loadOidcRuntimeConfiguration();
}

/** Shared server-only database adapter for auth and tenant authorization repositories. */
export function getPostgresAuthDatabase(runtime = getOidcRuntime()): AuthTransactionalDatabase {
  const poolInstance = getPool(runtime.databaseUrl);
  return {
    async query<Row = Record<string, unknown>>(sql: string, parameters: unknown[] = []) {
      const result = await poolInstance.query(sql, parameters as never[]);
      return { rows: result.rows as Row[] };
    },
    async transaction<T>(work: (tx: {
      query<Row = Record<string, unknown>>(sql: string, parameters?: unknown[]): Promise<{ rows: Row[] }>;
    }) => Promise<T>): Promise<T> {
      const connection = await poolInstance.connect();
      try {
        await connection.query("BEGIN");
        const value = await work({
          async query<Row = Record<string, unknown>>(sql: string, parameters: unknown[] = []) {
            const result = await connection.query(sql, parameters as never[]);
            return { rows: result.rows as Row[] };
          },
        });
        await connection.query("COMMIT");
        return value;
      } catch (error) {
        await connection.query("ROLLBACK");
        throw error;
      } finally {
        connection.release();
      }
    },
  };
}

export function getPostgresAuthRepository(runtime = getOidcRuntime()): PostgresAuthRepository {
  return new PostgresAuthRepository(
    getPostgresAuthDatabase(runtime),
    new Aes256GcmTransactionProtector(runtime.transactionEncryptionKey),
  );
}
