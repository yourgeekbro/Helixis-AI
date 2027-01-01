import { Pool } from "pg";
import { loadOidcInfrastructureConfiguration, loadOidcRuntimeConfiguration } from "./oidc-runtime-config";
import {
  Aes256GcmTransactionProtector, PostgresAuthRepository,
  type AuthTransactionalDatabase,
} from "./postgres-auth-repository";
import type { OidcInfrastructureConfiguration } from "./oidc-runtime-config";
import { PostgresOidcProviderRegistry } from "./postgres-oidc-provider-registry";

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

/** Legacy single-provider configuration retained for the original OIDC routes. */
export function getOidcRuntime() {
  return loadOidcRuntimeConfiguration();
}

/** Shared server-only PostgreSQL adapter; infrastructure does not require one global IdP. */
export function getPostgresAuthDatabase(
  runtime: OidcInfrastructureConfiguration = loadOidcInfrastructureConfiguration(),
): AuthTransactionalDatabase {
  return databaseForPool(getPool(runtime.databaseUrl));
}

let consolePool: Pool | undefined;
export function getIntegrationConsoleDatabase(): AuthTransactionalDatabase {
  const url = process.env.HELIXIS_INTEGRATION_CONSOLE_DATABASE_URL;
  if (!url || url === loadOidcInfrastructureConfiguration().databaseUrl) throw Error("CONSOLE_DATABASE_REQUIRED");
  if (!consolePool) {
    const local = ["localhost","127.0.0.1","[::1]"].includes(new URL(url).hostname);
    consolePool = new Pool({connectionString:url,max:4,connectionTimeoutMillis:5000,idleTimeoutMillis:30000,
      ssl:local && process.env.NODE_ENV!=="production" ? false : {rejectUnauthorized:true}});
  }
  return databaseForPool(consolePool);
}

function databaseForPool(poolInstance:Pool): AuthTransactionalDatabase {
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

export function getPostgresAuthRepository(
  runtime: OidcInfrastructureConfiguration = loadOidcInfrastructureConfiguration(),
): PostgresAuthRepository {
  return new PostgresAuthRepository(
    getPostgresAuthDatabase(runtime),
    new Aes256GcmTransactionProtector(runtime.transactionEncryptionKey),
  );
}

export function getPostgresOidcProviderRegistry(
  runtime: OidcInfrastructureConfiguration = loadOidcInfrastructureConfiguration(),
): PostgresOidcProviderRegistry {
  return new PostgresOidcProviderRegistry(getPostgresAuthDatabase(runtime));
}
