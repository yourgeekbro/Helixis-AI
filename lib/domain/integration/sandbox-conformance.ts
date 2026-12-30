/**
 * Offline evaluator for evidence emitted by a separately isolated connector sandbox.
 * This module never downloads, loads, or executes connector artifacts.
 */
import {
  ConnectorCapabilityManifest, ConnectorCapability,
  PublisherCertificationRecord, publisherCertificationMatches,
  validateConnectorCapabilityManifest,
} from "./connector-certification";
import {
  InstitutionalConnectionAuthorization, institutionalAuthorizationMatches,
} from "./connection-authorization";
import { NormalizedSourceReceipt, validateSourceReceipt } from "./source-receipts";

export interface SandboxExecutionEvidence {
  executionId: string;
  isolationProfile: "EPHEMERAL_NO_PROD_NETWORK";
  dataClassification: "SYNTHETIC_ONLY";
  artifactDigest: string;
  startedAt: string;
  completedAt: string;
  limits: {
    durationMs: number;
    memoryLimitMb: number;
    networkEgress: "DENY_ALL" | "ALLOWLISTED_OUTBOUND";
    outboundHosts: string[];
    inboundListeners: boolean;
    secretMaterialExposed: boolean;
  };
  observedOperations: Array<{
    capabilityId: string;
    protocol: string;
    interaction: string;
    dataDirection: string;
    resourceTypes: string[];
    scopes: string[];
    authMethod: string;
  }>;
  receipt: NormalizedSourceReceipt;
  importEvents: Array<{
    eventId: string;
    sequence: number;
    eventType: string;
    previousEventId: string | null;
    tenantId: string;
    importId: string;
    receiptId: string;
    eventFingerprint: string;
    idempotencyKey: string;
  }>;
  replay: {
    identicalRetryReturnedOriginal: boolean;
    conflictingRetryRejected: boolean;
  };
}

export interface SandboxExpectedScope {
  tenantId: string;
  organizationRef: string;
  facilityRefs: string[];
  publisherRef: string;
  integrationRef: string;
  connectorVersion: string;
  artifactDigest: string;
  /** Optional exact P73 registration binding for aggregate preflight callers. */
  registrationId?: string;
  /** Capability IDs actually authorized by the institution; defaults to the full manifest for legacy callers. */
  requiredCapabilityIds?: string[];
}

export interface SandboxConformancePolicy {
  maxDurationMs: number;
  maxMemoryLimitMb: number;
  allowedOutboundHosts: string[];
}

export type SandboxConformanceIssue =
  | "MANIFEST_INVALID" | "CERTIFICATION_INVALID" | "AUTHORIZATION_INVALID"
  | "EXECUTION_EVIDENCE_INVALID" | "ISOLATION_PROFILE_INVALID" | "NON_SYNTHETIC_DATA"
  | "ARTIFACT_DIGEST_MISMATCH" | "EXECUTION_TIME_INVALID" | "RESOURCE_LIMIT_EXCEEDED"
  | "NETWORK_POLICY_VIOLATION" | "INBOUND_LISTENER_FORBIDDEN" | "SECRET_EXPOSURE"
  | "OBSERVED_CAPABILITY_UNDECLARED" | "OBSERVED_PROTOCOL_MISMATCH"
  | "OBSERVED_INTERACTION_MISMATCH" | "OBSERVED_DIRECTION_MISMATCH"
  | "OBSERVED_RESOURCE_ESCALATION" | "OBSERVED_SCOPE_ESCALATION"
  | "OBSERVED_AUTH_METHOD_UNDECLARED" | "CERTIFIED_CAPABILITY_NOT_EXERCISED"
  | "AUTHORIZATION_SCOPE_MISMATCH" | "RECEIPT_INVALID" | "RECEIPT_SCOPE_MISMATCH"
  | "IMPORT_EVENT_CHAIN_INVALID" | "REPLAY_SAFETY_NOT_DEMONSTRATED"
  | "REQUIRED_CAPABILITY_INVALID" | "OBSERVED_CAPABILITY_OUT_OF_SCOPE";

export interface SandboxConformanceResult {
  valid: boolean;
  issues: SandboxConformanceIssue[];
  checkedCapabilityIds: string[];
  observedCapabilityIds: string[];
}

/** Evaluate signed/attested runner evidence; it does not itself establish runner trust. */
export function evaluateSandboxConformance(
  manifestInput: unknown,
  certificationInput: unknown,
  authorizationInput: unknown,
  expected: SandboxExpectedScope,
  evidenceInput: unknown,
  now: string,
  policy: SandboxConformancePolicy,
): SandboxConformanceResult {
  const issues: SandboxConformanceIssue[] = [];
  if (!validateConnectorCapabilityManifest(manifestInput).valid) {
    return { valid: false, issues: ["MANIFEST_INVALID"], checkedCapabilityIds: [], observedCapabilityIds: [] };
  }
  const manifest = manifestInput as ConnectorCapabilityManifest;
  const certification = certificationInput as PublisherCertificationRecord;
  const authorization = authorizationInput as InstitutionalConnectionAuthorization;
  const declaredCapabilityIds = manifest.capabilities.map((c) => c.capabilityId);
  const rawRequiredCapabilityIds: unknown = expected.requiredCapabilityIds ?? declaredCapabilityIds;
  const requiredCapabilityIds: string[] = Array.isArray(rawRequiredCapabilityIds)
    ? rawRequiredCapabilityIds.filter((id): id is string => typeof id === "string")
    : [];
  const requiredCapabilitySet = new Set(requiredCapabilityIds);
  const requiredCapabilitiesValid = Array.isArray(rawRequiredCapabilityIds) && requiredCapabilityIds.length > 0 &&
    requiredCapabilitySet.size === requiredCapabilityIds.length &&
    requiredCapabilityIds.every((id) => id.trim().length > 0 && declaredCapabilityIds.includes(id));
  if (!requiredCapabilitiesValid) issues.push("REQUIRED_CAPABILITY_INVALID");
  const certificationShapeValid = !!certification && Array.isArray(certification.certifiedCapabilityIds);
  if (!certificationShapeValid || !requiredCapabilitiesValid ||
      !publisherCertificationMatches(certification, manifest, requiredCapabilityIds, now)) issues.push("CERTIFICATION_INVALID");
  const authorizationShapeValid = !!authorization && Array.isArray(authorization.facilityRefs) &&
    Array.isArray(authorization.capabilityGrants);
  if (!authorizationShapeValid || !requiredCapabilitiesValid ||
      !institutionalAuthorizationMatches(authorization, { ...expected, requiredCapabilityIds }, now)) {
    issues.push("AUTHORIZATION_INVALID");
  }

  if (!evidenceInput || typeof evidenceInput !== "object" || Array.isArray(evidenceInput)) {
    return { valid: false, issues: [...issues, "EXECUTION_EVIDENCE_INVALID"], checkedCapabilityIds: requiredCapabilityIds, observedCapabilityIds: [] };
  }
  const evidence = evidenceInput as SandboxExecutionEvidence;
  if (!evidence.executionId || !evidence.artifactDigest || !Array.isArray(evidence.observedOperations) ||
      !evidence.limits || !Array.isArray(evidence.importEvents) || !evidence.receipt || !evidence.replay) {
    issues.push("EXECUTION_EVIDENCE_INVALID");
  }
  if (evidence.isolationProfile !== "EPHEMERAL_NO_PROD_NETWORK") issues.push("ISOLATION_PROFILE_INVALID");
  if (evidence.dataClassification !== "SYNTHETIC_ONLY") issues.push("NON_SYNTHETIC_DATA");
  if (evidence.artifactDigest !== manifest.artifactDigest || evidence.artifactDigest !== expected.artifactDigest) issues.push("ARTIFACT_DIGEST_MISMATCH");
  const started = Date.parse(evidence.startedAt);
  const completed = Date.parse(evidence.completedAt);
  if (!Number.isFinite(started) || !Number.isFinite(completed) || completed < started ||
      !Number.isFinite(Date.parse(now)) || completed > Date.parse(now)) issues.push("EXECUTION_TIME_INVALID");
  if (!Number.isSafeInteger(evidence.limits?.durationMs) || evidence.limits.durationMs < 1 ||
      evidence.limits.durationMs > policy.maxDurationMs ||
      !Number.isSafeInteger(evidence.limits?.memoryLimitMb) || evidence.limits.memoryLimitMb < 1 ||
      evidence.limits.memoryLimitMb > policy.maxMemoryLimitMb) issues.push("RESOURCE_LIMIT_EXCEEDED");
  if (!["DENY_ALL", "ALLOWLISTED_OUTBOUND"].includes(evidence.limits?.networkEgress) ||
      !Array.isArray(evidence.limits?.outboundHosts) ||
      evidence.limits.outboundHosts.some((host) => !policy.allowedOutboundHosts.includes(host)) ||
      (evidence.limits.networkEgress === "DENY_ALL" && evidence.limits.outboundHosts.length > 0)) issues.push("NETWORK_POLICY_VIOLATION");
  if (evidence.limits?.inboundListeners !== false) issues.push("INBOUND_LISTENER_FORBIDDEN");
  if (evidence.limits?.secretMaterialExposed !== false) issues.push("SECRET_EXPOSURE");

  const declared = new Map<string, ConnectorCapability>(manifest.capabilities.map((c) => [c.capabilityId, c]));
  const observed = new Set<string>();
  for (const operation of evidence.observedOperations ?? []) {
    observed.add(operation.capabilityId);
    if (!requiredCapabilitySet.has(operation.capabilityId)) issues.push("OBSERVED_CAPABILITY_OUT_OF_SCOPE");
    const capability = declared.get(operation.capabilityId);
    if (!capability) { issues.push("OBSERVED_CAPABILITY_UNDECLARED"); continue; }
    if (operation.protocol !== capability.protocol) issues.push("OBSERVED_PROTOCOL_MISMATCH");
    if (operation.interaction !== capability.interaction) issues.push("OBSERVED_INTERACTION_MISMATCH");
    if (operation.dataDirection !== capability.dataDirection) issues.push("OBSERVED_DIRECTION_MISMATCH");
    if (!operation.resourceTypes.every((v) => capability.resourceTypes.includes(v))) issues.push("OBSERVED_RESOURCE_ESCALATION");
    if (!operation.scopes.every((v) => capability.scopes.includes(v))) issues.push("OBSERVED_SCOPE_ESCALATION");
    if (!capability.authMethods.includes(operation.authMethod as never)) issues.push("OBSERVED_AUTH_METHOD_UNDECLARED");
    const grant = authorization?.capabilityGrants?.find((g) => g.capabilityId === operation.capabilityId);
    if (!grant || !operation.scopes.every((v) => grant.scopes.includes(v)) ||
        !operation.resourceTypes.every((v) => grant.resourceTypes.includes(v)) ||
        !grant.authMethods.includes(operation.authMethod as never)) issues.push("AUTHORIZATION_SCOPE_MISMATCH");
  }
  for (const id of requiredCapabilityIds) if (!observed.has(id)) issues.push("CERTIFIED_CAPABILITY_NOT_EXERCISED");

  if (validateSourceReceipt(evidence.receipt).length) issues.push("RECEIPT_INVALID");
  if (evidence.receipt?.tenantId !== expected.tenantId ||
      (expected.registrationId !== undefined
        ? evidence.receipt?.integrationRegistrationId !== expected.registrationId
        : evidence.receipt?.integrationRegistrationId === "") ||
      evidence.receipt?.connectionAuthorizationId !== authorization?.authorizationId ||
      evidence.receipt?.publisherRef !== expected.publisherRef ||
      evidence.receipt?.integrationRef !== expected.integrationRef ||
      evidence.receipt?.connectorVersion !== expected.connectorVersion ||
      evidence.receipt?.artifactDigest !== expected.artifactDigest) issues.push("RECEIPT_SCOPE_MISMATCH");

  const events = evidence.importEvents ?? [];
  let previous: string | null = null;
  let expectedSequence = 1;
  for (const event of events) {
    if (event.sequence !== expectedSequence || event.previousEventId !== previous ||
        event.tenantId !== expected.tenantId || event.importId !== evidence.receipt?.importId ||
        event.receiptId !== evidence.receipt?.receiptId ||
        (expectedSequence === 1 && event.eventType !== "RECEIPT_RECORDED")) {
      issues.push("IMPORT_EVENT_CHAIN_INVALID"); break;
    }
    previous = event.eventId;
    expectedSequence += 1;
  }
  if (events.length === 0) issues.push("IMPORT_EVENT_CHAIN_INVALID");
  if (evidence.replay?.identicalRetryReturnedOriginal !== true ||
      evidence.replay?.conflictingRetryRejected !== true) issues.push("REPLAY_SAFETY_NOT_DEMONSTRATED");

  return {
    valid: issues.length === 0,
    issues: [...new Set(issues)],
    checkedCapabilityIds: [...requiredCapabilityIds],
    observedCapabilityIds: [...observed].sort(),
  };
}
