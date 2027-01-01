import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { HELIXIS_SESSION_COOKIE } from "./require-current-session";
import { getPostgresAuthRepository } from "./postgres-auth-runtime";
import { authorizeSessionPermission, requireWebSession } from "./session-security";
import type { OidcProviderAdminActor } from "./postgres-oidc-provider-admin-repository";

export const OIDC_PROVIDER_ADMIN_PERMISSION = "organization.identity_providers.manage" as const;

export async function authorizeOidcProviderAdmin(
  tenantId: string,
  requireRecentMfa = true,
): Promise<
  { ok: true; actor: OidcProviderAdminActor } |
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
    const repository = getPostgresAuthRepository();
    const result = await requireWebSession(opaqueCookie, repository);
    if (!result.ok) {
      return { ok: false, response: NextResponse.json(
        { error: "AUTHENTICATION_REQUIRED" }, { status: 401, headers: { "Cache-Control": "no-store" } },
      ) };
    }
    const stepUp = authorizeSessionPermission(result.session, OIDC_PROVIDER_ADMIN_PERMISSION, Date.now());
    if (requireRecentMfa && !stepUp.allowed) {
      return { ok: false, response: NextResponse.json(
        { error: "RECENT_MFA_REQUIRED" }, { status: 428, headers: { "Cache-Control": "no-store" } },
      ) };
    }
    return {
      ok: true,
      actor: {
        tenantId,
        issuer: result.session.principal.issuer,
        subject: result.session.principal.subject,
        ...(result.session.mfaAuthenticatedAt && result.session.mfaMethod
          ? {
              mfaAuthenticatedAt: result.session.mfaAuthenticatedAt,
              mfaMethod: result.session.mfaMethod,
            }
          : {}),
      },
    };
  } catch {
    return { ok: false, response: NextResponse.json(
      { error: "AUTHENTICATION_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "no-store" } },
    ) };
  }
}

export async function readBoundedJson(request: Request, maxBytes = 32768): Promise<Record<string, unknown> | null> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1024 || maxBytes > 65536) return null;
  const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/json") return null;
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export function adminError(reason: string): NextResponse {
  const status = reason === "INPUT_INVALID" ? 400 :
    reason === "ACTOR_MEMBERSHIP_INACTIVE" || reason === "ORGANIZATION_INACTIVE" ? 403 :
    reason === "PERMISSION_DENIED" ? 403 :
    reason === "NOT_FOUND" ? 404 :
    reason === "VERSION_CONFLICT" ? 409 :
    reason === "SELF_APPROVAL_DENIED" ? 403 :
    reason === "INVALID_TRANSITION" || reason === "NO_CHANGE" ? 409 : 400;
  return NextResponse.json(
    { error: reason }, { status, headers: { "Cache-Control": "no-store" } },
  );
}
