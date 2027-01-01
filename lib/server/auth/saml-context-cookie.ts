import { createHmac, timingSafeEqual } from "node:crypto";

export const SAML_INIT_COOKIE = "__Host-helixis-saml-init";
export const SAML_CONTEXT_COOKIE = "__Host-helixis-saml-context";
export const SAML_COOKIE_TTL_SECONDS = 300;

export interface SamlInitiationContext {
  tenantId: string;
  providerId: string;
  providerVersion: number;
  authnRequestId: string;
  idpEntityId: string;
  idpSsoUrl: string;
  spEntityId: string;
  acsUrl: string;
  maxAuthenticationAgeSeconds: number;
  authnRequestsSigned: boolean;
  issuedAt: number;
  expiresAt: number;
}

function cookieKey(): Buffer {
  const encoded = process.env.HELIXIS_SAML_CONTEXT_COOKIE_KEY?.trim();
  if (!encoded) throw new Error("SAML_CONTEXT_COOKIE_KEY_MISSING");
  const key = /^[a-f0-9]{64}$/i.test(encoded)
    ? Buffer.from(encoded, "hex")
    : Buffer.from(encoded, "base64");
  if (key.length !== 32) throw new Error("SAML_CONTEXT_COOKIE_KEY_INVALID");
  return key;
}

function validUri(value: unknown, requireHttps: boolean): value is string {
  if (typeof value !== "string" || value.length < 1 || value.length > 2048) return false;
  try {
    const uri = new URL(value);
    return uri.username === "" && uri.password === "" && uri.hash === ""
      && (requireHttps
        ? uri.protocol === "https:" && uri.hostname !== ""
        : ["https:", "http:", "urn:"].includes(uri.protocol));
  } catch {
    // SAML entity IDs may be URNs, which URL accepts only with a scheme-specific path.
    return typeof value === "string" && /^[A-Za-z][A-Za-z0-9+.-]*:[^\s]+$/.test(value)
      && !value.includes("#");
  }
}

function validateContext(value: unknown, now: number): value is SamlInitiationContext {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const context = value as Record<string, unknown>;
  const expectedKeys = [
    "tenantId", "providerId", "providerVersion", "authnRequestId",
    "idpEntityId", "idpSsoUrl", "spEntityId", "acsUrl",
    "maxAuthenticationAgeSeconds", "authnRequestsSigned", "issuedAt", "expiresAt",
  ].sort();
  if (Object.keys(context).sort().join("|") !== expectedKeys.join("|")) return false;

  return typeof context.tenantId === "string"
    && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(context.tenantId)
    && typeof context.providerId === "string"
    && /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(context.providerId)
    && Number.isSafeInteger(context.providerVersion) && Number(context.providerVersion) > 0
    && typeof context.authnRequestId === "string"
    && /^_[A-Za-z0-9_-]{43}$/.test(context.authnRequestId)
    && validUri(context.idpEntityId, false)
    && validUri(context.idpSsoUrl, true)
    && validUri(context.spEntityId, false)
    && validUri(context.acsUrl, true)
    && Number.isInteger(context.maxAuthenticationAgeSeconds)
    && Number(context.maxAuthenticationAgeSeconds) >= 60
    && Number(context.maxAuthenticationAgeSeconds) <= 3600
    && typeof context.authnRequestsSigned === "boolean"
    && Number.isSafeInteger(context.issuedAt)
    && Number.isSafeInteger(context.expiresAt)
    && Number(context.issuedAt) <= now + 30000
    && Number(context.expiresAt) > now
    && Number(context.expiresAt) > Number(context.issuedAt)
    && Number(context.expiresAt) - Number(context.issuedAt) <= SAML_COOKIE_TTL_SECONDS * 1000;
}

export function signSamlInitiationContext(context: SamlInitiationContext): string {
  if (!validateContext(context, context.issuedAt)) throw new Error("SAML_CONTEXT_INVALID");
  const payload = Buffer.from(JSON.stringify(context), "utf8").toString("base64url");
  const signature = createHmac("sha256", cookieKey()).update(payload, "ascii").digest("base64url");
  const value = payload + "." + signature;
  if (value.length > 4096) throw new Error("SAML_CONTEXT_COOKIE_TOO_LARGE");
  return value;
}

export function verifySamlInitiationContext(
  cookieValue: string | undefined,
  now = Date.now(),
): SamlInitiationContext | null {
  if (!cookieValue || cookieValue.length > 4096) return null;
  const parts = cookieValue.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  try {
    const expected = createHmac("sha256", cookieKey()).update(parts[0], "ascii").digest();
    const supplied = Buffer.from(parts[1], "base64url");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
    const payload = Buffer.from(parts[0], "base64url");
    if (payload.length > 3072) return null;
    const parsed: unknown = JSON.parse(payload.toString("utf8"));
    return validateContext(parsed, now) ? parsed : null;
  } catch {
    return null;
  }
}
