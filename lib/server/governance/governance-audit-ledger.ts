import { createHash, timingSafeEqual } from "node:crypto";
import type { GovernanceSignaturePayload, GovernanceTrustKey, SignedGovernanceEnvelope } from "./governance-signature-verifier";
import { canonicalizeGovernancePayload, verifyGovernanceSignature } from "./governance-signature-verifier";

export interface GovernanceAuditAppendPayload extends GovernanceSignaturePayload {
  auditId: string;
  registerId: string;
  registerVersion: number;
  eventType: "REGISTER_VERSION_APPENDED" | "APPROVAL_EVENT_APPENDED" | "APPROVAL_REVOKED" |
    "APPROVAL_SUPERSEDED" | "REVIEW_SUBMITTED" | "DECISION_COMPUTED";
  action: string;
  outcome: "SUCCESS" | "DENIED" | "REJECTED" | "FAILURE";
  occurredAt: string;
  actorIssuer: string;
  actorSubject: string;
  reason: string | null;
  requestId: string;
}
export interface GovernanceAuditPayload extends GovernanceAuditAppendPayload {
  sequence: number;
}
export interface GovernanceAuditLedgerEntry {
  payload: GovernanceAuditPayload;
  previousHash: string;
  eventHash: string;
}
export interface GovernanceAuditCheckpoint {
  payload: GovernanceSignaturePayload;
  signature: SignedGovernanceEnvelope;
}
export interface GovernanceAuditVerificationResult {
  valid: boolean;
  checkpointVerified: boolean;
  eventCount: number;
  headSequence: number;
  headHash: string;
  issues: Array<{ code: string; sequence: number | null }>;
}
export interface GovernanceAuditAppendInput {
  tenantId: string;
  idempotencyKey: string;
  payload: GovernanceAuditAppendPayload;
}
export interface GovernanceAuditRepository {
  append(input: GovernanceAuditAppendInput): Promise<GovernanceAuditLedgerEntry>;
  list(input: { tenantId: string; registerId: string; limit?: number }): Promise<GovernanceAuditLedgerEntry[]>;
}

const ZERO_HASH = "0".repeat(64);
const DOMAIN = "HELIXIS-GOVERNANCE-AUDIT-CHAIN-V1";
const EVENT_TYPES = ["REGISTER_VERSION_APPENDED","APPROVAL_EVENT_APPENDED","APPROVAL_REVOKED",
  "APPROVAL_SUPERSEDED","REVIEW_SUBMITTED","DECISION_COMPUTED"] as const;

function validHash(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}
function equalHash(a: string, b: string): boolean {
  if (!validHash(a) || !validHash(b)) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

export function computeGovernanceAuditHash(
  payload: GovernanceAuditPayload,
  previousHash: string,
): string {
  if (!validHash(previousHash)) throw new Error("Previous audit hash is invalid.");
  const canonical = canonicalizeGovernancePayload(payload);
  if (canonical === null) throw new Error("Audit payload is invalid.");
  return createHash("sha256").update(DOMAIN + "\n" + previousHash + "\n" + canonical).digest("hex");
}

/** Verifies an entire ordered chain and, optionally, a signed head checkpoint. */
export function verifyGovernanceAuditLedger(
  entries: readonly GovernanceAuditLedgerEntry[],
  options: {
    registerId: string;
    checkpoint?: GovernanceAuditCheckpoint;
    trustKeys?: readonly GovernanceTrustKey[];
    now?: Date;
  },
): GovernanceAuditVerificationResult {
  const issues: Array<{ code: string; sequence: number | null }> = [];
  let expectedSequence = 1;
  let previousHash = ZERO_HASH;
  for (const entry of entries) {
    const payload = entry?.payload;
    if (!payload || payload.registerId !== options.registerId ||
        payload.sequence !== expectedSequence || !EVENT_TYPES.includes(payload.eventType as typeof EVENT_TYPES[number])) {
      issues.push({ code: "EVENT_SCOPE_OR_SEQUENCE_INVALID", sequence: payload?.sequence ?? null });
      expectedSequence = Number.isSafeInteger(payload?.sequence) ? payload.sequence + 1 : expectedSequence + 1;
      continue;
    }
    if (!equalHash(entry.previousHash, previousHash)) {
      issues.push({ code: "PREVIOUS_HASH_MISMATCH", sequence: payload.sequence });
    }
    let calculated: string | null = null;
    try { calculated = computeGovernanceAuditHash(payload, entry.previousHash); } catch { /* report below */ }
    if (!calculated || !equalHash(entry.eventHash, calculated)) {
      issues.push({ code: "EVENT_HASH_MISMATCH", sequence: payload.sequence });
    }
    previousHash = entry.eventHash;
    expectedSequence = payload.sequence + 1;
  }
  let checkpointVerified = false;
  if (options.checkpoint) {
    const checkpointPayload = options.checkpoint.payload;
    const lastSequence = entries.length ? entries[entries.length - 1].payload.sequence : 0;
    const matches = checkpointPayload.registerId === options.registerId &&
      checkpointPayload.headSequence === lastSequence &&
      checkpointPayload.headHash === (entries.length ? entries[entries.length - 1].eventHash : ZERO_HASH);
    const verification = verifyGovernanceSignature(
      options.checkpoint.signature, options.trustKeys ?? [], "AUDIT_CHECKPOINT",
      checkpointPayload, options.now ?? new Date(), "SECURITY",
    );
    checkpointVerified = matches && verification.valid;
    if (!matches) issues.push({ code: "CHECKPOINT_HEAD_MISMATCH", sequence: lastSequence });
    if (!verification.valid) issues.push({ code: "CHECKPOINT_SIGNATURE_INVALID", sequence: lastSequence });
  }
  return {
    valid: issues.length === 0,
    checkpointVerified,
    eventCount: entries.length,
    headSequence: entries.length ? entries[entries.length - 1].payload.sequence : 0,
    headHash: entries.length ? entries[entries.length - 1].eventHash : ZERO_HASH,
    issues,
  };
}
