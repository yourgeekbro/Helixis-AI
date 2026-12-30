import { NextResponse } from "next/server";
import {
  authorizeOidcProviderAdmin, adminError, readBoundedJson,
} from "../../../../../../../lib/server/auth/oidc-provider-admin-http";
import { getPostgresAuthDatabase } from "../../../../../../../lib/server/auth/postgres-auth-runtime";
import { loadOidcInfrastructureConfiguration } from "../../../../../../../lib/server/auth/oidc-runtime-config";
import {
  PostgresOidcProviderAdministrationRepository,
} from "../../../../../../../lib/server/auth/postgres-oidc-provider-admin-repository";
import {
  loadInstitutionOidcRuntimeForValidation,
} from "../../../../../../../lib/server/auth/institution-oidc-runtime";
import {
  validateOidcProviderMetadata,
} from "../../../../../../../lib/server/auth/oidc-provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ tenantId: string; providerId: string }>;
}
function repository() {
  return new PostgresOidcProviderAdministrationRepository(getPostgresAuthDatabase());
}

export async function POST(request: Request, context: RouteContext) {
  const { tenantId, providerId } = await context.params;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(providerId)) {
    return adminError("INPUT_INVALID");
  }
  const authorization = await authorizeOidcProviderAdmin(tenantId);
  if (!authorization.ok) return authorization.response;

  const body = await readBoundedJson(request);
  if (!body || !Number.isSafeInteger(body.expectedVersion) || (body.expectedVersion as number) < 1) {
    return adminError("INPUT_INVALID");
  }

  try {
    const repo = repository();
    const before = await repo.listProviders(authorization.actor);
    if (!before.ok) return adminError(before.reason);
    const registered = before.value.find((item) => item.providerId === providerId);
    if (!registered) return adminError("NOT_FOUND");
    if (registered.version !== body.expectedVersion) return adminError("VERSION_CONFLICT");

    const infrastructure = loadOidcInfrastructureConfiguration();
    const loaded = await loadInstitutionOidcRuntimeForValidation(
      { tenantId, providerId },
      infrastructure,
    );
    const validation = await validateOidcProviderMetadata(loaded.runtime);

    // Discard the result if the provider changed while discovery was running.
    const after = await repo.listProviders(authorization.actor);
    if (!after.ok) return adminError(after.reason);
    const latest = after.value.find((item) => item.providerId === providerId);
    if (!latest || latest.version !== body.expectedVersion) return adminError("VERSION_CONFLICT");

    return NextResponse.json({
      data: {
        providerId,
        providerVersion: registered.version,
        checkedAt: new Date().toISOString(),
        ...validation,
      },
    }, {
      headers: {
        "Cache-Control": "no-store",
        "Pragma": "no-cache",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "PROVIDER_VALIDATION_UNAVAILABLE" },
      { status: 503, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
    );
  }
}
