export const OIDC_PROVIDER_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const TENANT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function buildOidcProviderCallbackUri(
  appOrigin: string,
  tenantId: string,
  providerId: string,
): string | null {
  if (!TENANT_ID_PATTERN.test(tenantId) || !OIDC_PROVIDER_ID_PATTERN.test(providerId)) return null;
  let origin: URL;
  try {
    origin = new URL(appOrigin);
  } catch {
    return null;
  }
  const isLocalDevelopment = origin.hostname === "localhost" ||
    origin.hostname === "127.0.0.1" || origin.hostname === "[::1]";
  if (origin.protocol !== "https:" && !(isLocalDevelopment && origin.protocol === "http:")) return null;
  if (origin.username || origin.password || origin.search || origin.hash || origin.pathname !== "/") return null;
  return new URL(
    "/api/auth/oidc/callback/" + encodeURIComponent(tenantId) + "/" + encodeURIComponent(providerId),
    origin.origin,
  ).toString();
}

export function parseOidcProviderScopes(value: string): string[] {
  const parts = value.split(",").map((item) => item.trim()).filter(Boolean);
  return [...new Set(parts)];
}

export function isValidOidcProviderSecretReference(value: string): boolean {
  return /^env:HELIXIS_OIDC_PROVIDER_SECRET_[A-Z0-9_]{1,100}$/.test(value);
}

export function parseMaxAuthenticationAgeSeconds(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 60 && parsed <= 86400 ? parsed : null;
}
