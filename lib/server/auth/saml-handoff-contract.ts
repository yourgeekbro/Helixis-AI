import { TextDecoder } from "node:util";
import type { VerifiedIdentity } from "./contracts";

const MAX_ENVELOPE_BYTES = 16 * 1024;
const MAX_ENCODED_ENVELOPE_CHARS = 24 * 1024;
const MAX_ISSUER_CHARS = 2048;
const MAX_SUBJECT_CHARS = 512;
const MAX_DISPLAY_NAME_CHARS = 160;
const MAX_ASSURANCE_CHARS = 512;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/u;
const ISO_INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;

export interface SamlHandoffExpectation {
  tenantId: string;
  providerId: string;
  providerVersion: number;
  acsUrl: string;
}

export interface VerifiedSamlHandoff {
  tenantId: string;
  providerId: string;
  providerVersion: number;
  authnRequestId: string;
  spEntityId: string;
  acsUrl: string;
  identity: VerifiedIdentity;
}

function invalid(): never {
  throw new Error("SAML_HANDOFF_INVALID");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireExactKeys(value: Record<string, unknown>, allowed: readonly string[]): void {
  const actual = Object.keys(value);
  if (actual.length !== allowed.length || actual.some((key) => !allowed.includes(key))) invalid();
}

function requiredText(value: unknown, maximumLength: number): value is string {
  return typeof value === "string" && value.trim().length > 0
    && value.length <= maximumLength && !CONTROL_CHARACTERS.test(value);
}

function strictInstant(value: unknown): number {
  if (typeof value !== "string") invalid();
  const match = ISO_INSTANT.exec(value);
  if (!match) invalid();

  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const calendar = new Date(0);
  calendar.setUTCFullYear(year, month - 1, day);
  calendar.setUTCHours(hour, minute, second, 0);
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1
      || calendar.getUTCDate() !== day || calendar.getUTCHours() !== hour
      || calendar.getUTCMinutes() !== minute || calendar.getUTCSeconds() !== second) {
    invalid();
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) invalid();
  return timestamp;
}

function decodeCanonicalEnvelope(encoded: unknown): Record<string, unknown> {
  if (typeof encoded !== "string" || encoded.length === 0
      || encoded.length > MAX_ENCODED_ENVELOPE_CHARS
      || encoded.length % 4 !== 0
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    invalid();
  }

  const bytes = Buffer.from(encoded, "base64");
  try {
    if (bytes.length === 0 || bytes.length > MAX_ENVELOPE_BYTES
        || bytes.toString("base64") !== encoded) invalid();

    let json: string;
    try {
      json = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      return invalid();
    }

    let value: unknown;
    try {
      value = JSON.parse(json) as unknown;
    } catch {
      return invalid();
    }
    if (!isRecord(value)) invalid();
    return value;
  } finally {
    bytes.fill(0);
  }
}

/**
 * Accepts only the fixed server-generated envelope schema and binds it to the
 * callback route plus the authenticated outer consume response. The identity
 * contract intentionally has no groups, roles, memberships or permissions.
 */
export function parseVerifiedSamlHandoff(
  consumed: unknown,
  expected: SamlHandoffExpectation,
  nowMs = Date.now(),
): VerifiedSamlHandoff {
  if (!isRecord(consumed) || !isRecord(expected)
      || !requiredText(expected.tenantId, 128)
      || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(expected.tenantId)
      || !requiredText(expected.providerId, 64)
      || !/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(expected.providerId)
      || !Number.isSafeInteger(expected.providerVersion) || expected.providerVersion < 1
      || !requiredText(expected.acsUrl, 2048)
      || !Number.isFinite(nowMs)) invalid();

  requireExactKeys(consumed, [
    "tenantId", "providerId", "providerVersion", "authnRequestId",
    "spEntityId", "acsUrl", "identityEnvelopeJson",
  ]);
  if (consumed.tenantId !== expected.tenantId
      || consumed.providerId !== expected.providerId
      || consumed.providerVersion !== expected.providerVersion
      || !requiredText(consumed.authnRequestId, 64)
      || !/^_[A-Za-z0-9_-]{43}$/.test(consumed.authnRequestId)
      || !requiredText(consumed.spEntityId, 2048)
      || !requiredText(consumed.acsUrl, 2048)
      || consumed.acsUrl !== expected.acsUrl) invalid();

  const envelope = decodeCanonicalEnvelope(consumed.identityEnvelopeJson);
  requireExactKeys(envelope, [
    "schemaVersion", "tenantId", "providerId", "providerVersion",
    "spEntityId", "acsUrl", "identity",
  ]);
  if (envelope.schemaVersion !== 1
      || envelope.tenantId !== expected.tenantId
      || envelope.providerId !== expected.providerId
      || envelope.providerVersion !== expected.providerVersion
      || envelope.spEntityId !== consumed.spEntityId
      || envelope.acsUrl !== consumed.acsUrl
      || !isRecord(envelope.identity)) invalid();

  const identity = envelope.identity;
  const allowedIdentityKeys = [
    "issuer", "subject", "displayName", "authenticatedAt", "expiresAt", "assuranceLevel",
  ] as const;
  const actualIdentityKeys = Object.keys(identity);
  if (actualIdentityKeys.some((key) => !allowedIdentityKeys.includes(key as typeof allowedIdentityKeys[number]))
      || !["issuer", "subject", "displayName", "authenticatedAt", "expiresAt"]
        .every((key) => Object.prototype.hasOwnProperty.call(identity, key))) invalid();

  if (!requiredText(identity.issuer, MAX_ISSUER_CHARS)
      || !requiredText(identity.subject, MAX_SUBJECT_CHARS)
      || !/^saml-nameid-v1:[A-Za-z0-9_-]{1,490}$/.test(identity.subject)
      || !requiredText(identity.displayName, MAX_DISPLAY_NAME_CHARS)
      || (identity.assuranceLevel !== undefined
          && !requiredText(identity.assuranceLevel, MAX_ASSURANCE_CHARS))) invalid();

  const authenticatedAt = strictInstant(identity.authenticatedAt);
  const expiresAt = strictInstant(identity.expiresAt);
  if (authenticatedAt > nowMs + 60_000 || expiresAt <= nowMs || expiresAt <= authenticatedAt) invalid();

  return {
    tenantId: expected.tenantId,
    providerId: expected.providerId,
    providerVersion: expected.providerVersion,
    authnRequestId: consumed.authnRequestId,
    spEntityId: consumed.spEntityId,
    acsUrl: consumed.acsUrl,
    identity: {
      issuer: identity.issuer,
      subject: identity.subject,
      displayName: identity.displayName,
      authenticatedAt: new Date(authenticatedAt).toISOString(),
      expiresAt: new Date(expiresAt).toISOString(),
      ...(typeof identity.assuranceLevel === "string"
        ? { assuranceLevel: identity.assuranceLevel } : {}),
    },
  };
}
