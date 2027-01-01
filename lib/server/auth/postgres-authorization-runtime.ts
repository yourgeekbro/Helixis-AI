import { PostgresOrganizationAccessRepository } from "./postgres-organization-access-repository";
import { getPostgresAuthDatabase } from "./postgres-auth-runtime";
import { loadOidcInfrastructureConfiguration } from "./oidc-runtime-config";

/** Tenant repository; every operation opens a transaction and sets the RLS tenant scope. */
export function getPostgresOrganizationAccessRepository(runtime = loadOidcInfrastructureConfiguration()) {
  return new PostgresOrganizationAccessRepository(getPostgresAuthDatabase(runtime));
}
