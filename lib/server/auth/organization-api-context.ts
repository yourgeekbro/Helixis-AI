import { NextRequest, NextResponse } from "next/server";
import { requireWebSession } from "./session-security";
import { getPostgresAuthRepository } from "./postgres-auth-runtime";
import { loadOidcInfrastructureConfiguration } from "./oidc-runtime-config";
import { getPostgresOrganizationAccessRepository } from "./postgres-authorization-runtime";
import { resolveOrganizationAccess, type OrganizationAccessContext } from "./organization-access";
import { enforceBetaMutation, type BetaMutationAction } from "./beta-mutation-limit";
import type { VerifiedIdentity } from "./contracts";

export type OrganizationApiContext = {
  runtime: ReturnType<typeof loadOidcInfrastructureConfiguration>;
  principal: VerifiedIdentity;
  access: OrganizationAccessContext;
  repository: ReturnType<typeof getPostgresOrganizationAccessRepository>;
};
export type OrganizationApiContextResult =
  | { ok: true; context: OrganizationApiContext }
  | { ok: false; response: NextResponse };

function jsonError(error: string, status: number): NextResponse {
  return NextResponse.json({ error }, {
    status,
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}


export type AuthenticatedApiContext = {
  runtime: ReturnType<typeof loadOidcInfrastructureConfiguration>;
  principal: VerifiedIdentity;
  repository: ReturnType<typeof getPostgresOrganizationAccessRepository>;
};
export type AuthenticatedApiContextResult =
  | { ok: true; context: AuthenticatedApiContext }
  | { ok: false; response: NextResponse };

/** Authenticates a person without assuming any organization membership. */
export async function resolveAuthenticatedApiContext(
  request: NextRequest,
  mutation = false,
  action:BetaMutationAction="ORGANIZATION_MUTATION",
): Promise<AuthenticatedApiContextResult> {
  let runtime: ReturnType<typeof loadOidcInfrastructureConfiguration>;
  try {
    runtime = loadOidcInfrastructureConfiguration();
  } catch {
    return { ok: false, response: jsonError("AUTH_CONFIGURATION_UNAVAILABLE", 503) };
  }
  if (mutation &&
      (request.headers.get("origin") !== runtime.appOrigin ||
       request.headers.get("sec-fetch-site") === "cross-site")) {
    return { ok: false, response: jsonError("REQUEST_ORIGIN_DENIED", 403) };
  }
  try {
    const token = request.cookies.get("__Host-helixis_session")?.value;
    const session = await requireWebSession(token, getPostgresAuthRepository(runtime));
    if (!session.ok) return { ok: false, response: jsonError("SESSION_REQUIRED", 401) };
    if(mutation) {
      const limited=await enforceBetaMutation(runtime,session.session.principal,action);
      if(limited)return {ok:false,response:limited};
    }
    return {
      ok: true,
      context: {
        runtime,
        principal: session.session.principal,
        repository: getPostgresOrganizationAccessRepository(runtime),
      },
    };
  } catch {
    return { ok: false, response: jsonError("AUTHORIZATION_UNAVAILABLE", 503) };
  }
}

/** Resolves session, organization and membership from server-side records only. */
export async function resolveOrganizationApiContext(
  request: NextRequest,
  tenantId: string,
  mutation = false,
): Promise<OrganizationApiContextResult> {
  let runtime: ReturnType<typeof loadOidcInfrastructureConfiguration>;
  try {
    runtime = loadOidcInfrastructureConfiguration();
  } catch {
    return { ok: false, response: jsonError("AUTH_CONFIGURATION_UNAVAILABLE", 503) };
  }
  if (mutation &&
      (request.headers.get("origin") !== runtime.appOrigin ||
       request.headers.get("sec-fetch-site") === "cross-site")) {
    return { ok: false, response: jsonError("REQUEST_ORIGIN_DENIED", 403) };
  }
  try {
    const token = request.cookies.get("__Host-helixis_session")?.value;
    const session = await requireWebSession(token, getPostgresAuthRepository(runtime));
    if (!session.ok) return { ok: false, response: jsonError("SESSION_REQUIRED", 401) };
    const repository = getPostgresOrganizationAccessRepository(runtime);
    const access = await resolveOrganizationAccess(
      session.session.principal, tenantId, undefined, repository, repository,
    );
    if (!access.ok) return { ok: false, response: jsonError("ORGANIZATION_ACCESS_DENIED", 403) };
    if(mutation) {
      const limited=await enforceBetaMutation(runtime,session.session.principal,"ORGANIZATION_MUTATION");
      if(limited)return {ok:false,response:limited};
    }
    return {
      ok: true,
      context: {
        runtime, principal: session.session.principal,
        access: access.context, repository,
      },
    };
  } catch {
    return { ok: false, response: jsonError("AUTHORIZATION_UNAVAILABLE", 503) };
  }
}

export function hasOrganizationPermission(
  context: OrganizationApiContext,
  permission: "organization.members.manage" | "organization.facilities.manage" | "organization.roles.manage" | "organization.audit.read",
): boolean {
  return context.access.permissions.has(permission);
}

export function jsonApiError(error: string, status: number): NextResponse {
  return jsonError(error, status);
}
