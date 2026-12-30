import { PostgresOrganizationAccessRepository } from "./postgres-organization-access-repository";
import { getOidcRuntime, getPostgresAuthDatabase } from "./postgres-auth-runtime";

/** Tenant repository; every operation opens a transaction and sets the RLS tenant scope. */
export function getPostgresOrganizationAccessRepository(runtime = getOidcRuntime()) {
  return new PostgresOrganizationAccessRepository(getPostgresAuthDatabase(runtime));
}
