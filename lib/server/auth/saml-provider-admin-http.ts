import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { HELIXIS_SESSION_COOKIE } from "./require-current-session";
import { requireWebSession, hasRecentMfa } from "./session-security";
import { getPostgresAuthRepository } from "./postgres-auth-runtime";
import { getPostgresOrganizationAccessRepository } from "./postgres-authorization-runtime";
import { resolveOrganizationAccess } from "./organization-access";

export const SAML_PROVIDER_ADMIN_PERMISSION = "organization.identity_providers.manage" as const;

export async function authorizeSamlProviderAdmin(tenantId: string): Promise<
  { ok: true; actor: {
    tenantId: string; membershipId: string; issuer: string; subject: string;
    mfaAuthenticatedAt: string; mfaMethod: "TOTP" | "WEBAUTHN" | "PASSKEY";
  } } |
  { ok: false; response: NextResponse }
> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(tenantId)) {
    return { ok: false, response: NextResponse.json(
      { error: "TENANT_SCOPE_INVALID" }, { status: 400, headers: { "Cache-Control": "no-store" } },
    ) };
  }
  try {
    const cookieStore = await cookies();
    const opaqueCookie = cookieStore.get(HELIXIS_SESSION_COOKIE)?.value;
    const sessionResult = await requireWebSession(opaqueCookie, getPostgresAuthRepository());
    if (!sessionResult.ok) {
      return { ok: false, response: NextResponse.json(
        { error: "AUTHENTICATION_REQUIRED" }, { status: 401, headers: { "Cache-Control": "no-store" } },
      ) };
    }
    const session = sessionResult.session;
    if (!hasRecentMfa(session, Date.now()) || !session.mfaAuthenticatedAt || !session.mfaMethod) {
      return { ok: false, response: NextResponse.json(
        { error: "RECENT_MFA_REQUIRED" }, { status: 428, headers: { "Cache-Control": "no-store" } },
      ) };
    }
    const repository = getPostgresOrganizationAccessRepository();
    const access = await resolveOrganizationAccess(
      session.principal, tenantId, undefined, repository, repository,
    );
    if (!access.ok) {
      const status = access.reason === "MEMBERSHIP_NOT_FOUND" ||
        access.reason === "MEMBERSHIP_INACTIVE" || access.reason === "ORGANIZATION_INACTIVE" ? 403 : 403;
      return { ok: false, response: NextResponse.json(
        { error: "PERMISSION_DENIED" }, { status, headers: { "Cache-Control": "no-store" } },
      ) };
    }
    if (!access.context.permissions.has(SAML_PROVIDER_ADMIN_PERMISSION)) {
      return { ok: false, response: NextResponse.json(
        { error: "PERMISSION_DENIED" }, { status: 403, headers: { "Cache-Control": "no-store" } },
      ) };
    }
    return {
      ok: true,
      actor: {
        tenantId,
        membershipId: access.context.membership.membershipId,
        issuer: session.principal.issuer,
        subject: session.principal.subject,
        mfaAuthenticatedAt: session.mfaAuthenticatedAt,
        mfaMethod: session.mfaMethod,
      },
    };
  } catch {
    return { ok: false, response: NextResponse.json(
      { error: "AUTHENTICATION_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "no-store" } },
    ) };
  }
}

export function requireSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}
