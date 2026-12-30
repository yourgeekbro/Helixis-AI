/**
 * P78: final, read-only integration release-readiness evaluation.
 *
 * This composes current registration/certification/authorization, P75 preflight,
 * P76 trusted runner evidence, P77 persisted receipt/import history, institutional
 * release approval, and independently-owned operational-control evidence.
 *
 * It creates a sanitized operator evidence package. It never enables production
 * activation, changes lifecycle state, retrieves credentials, or contacts systems.
 */
import { createHash } from "node:crypto";
import {
  ConnectorCapabilityManifest,
  PublisherCertificationRecord,
  publisherCertificationMatches,
  validateConnectorCapabilityManifest,
} from "./connector-certification";
import {
  InstitutionalConnectionAuthorization,
  institutionalAuthorizationMatches,
} from "./connection-authorization";
import { IntegrationRegistration, validateIntegrationRegistration } from "./integration-registry";
import {
  IntegrationOnboardingPreflightResult,
} from "./onboarding-preflight";
import {
  TrustedSandboxOperationalValidationResult,
} from "./trusted-sandbox-operational-validation";
import {
  ImportEvent,
  ImportLifecycleSnapshot,
  NormalizedSourceReceipt,
  nextImportLifecycleSnapshot,
  validateSourceReceipt,
} from "./source-receipts";
import {
  importEventFingerprint,
  sourceReceiptFingerprint,
} from "./postgres-source-receipt-import-event-repository";

export const REQUIRED_RELEASE_CONTROLS = [
  "INSTITUTIONAL_IDENTITY_AND_TENANT_ACCESS",
  "INSTITUTIONAL_SECRET_MANAGEMENT_AND_ROTATION",
  "PLATFORM_TRUSTED_RUNNER_DEPLOYMENT_AND_ISOLATION",
  "INSTITUTIONAL_SOURCE_ENDPOINT_AND_NETWORK_APPROVAL",
  "INSTITUTIONAL_AUDIT_MONITORING_AND_INCIDENT_RESPONSE",
  "INSTITUTIONAL_DATABASE_MIGRATION_AND_BACKUP_RECOVERY",
  "INSTITUTIONAL_DATA_PROTECTION_AND_CLINICAL_GOVERNANCE",
  "INSTITUTIONAL_OPERATIONAL_OWNERSHIP_AND_SUPPORT",
] as const;

export type ReleaseControlId = typeof REQUIRED_RELEASE_CONTROLS[number];
export type ReleaseControlAuthority = "INSTITUTION" | "PLATFORM";

const CONTROL_AUTHORITY: Record<ReleaseControlId, ReleaseControlAuthority> = {
  INSTITUTIONAL_IDENTITY_AND_TENANT_ACCESS: "INSTITUTION",
  INSTITUTIONAL_SECRET_MANAGEMENT_AND_ROTATION: "INSTITUTION",
  PLATFORM_TRUSTED_RUNNER_DEPLOYMENT_AND_ISOLATION: "PLATFORM",
  INSTITUTIONAL_SOURCE_ENDPOINT_AND_NETWORK_APPROVAL: "INSTITUTION",
  INSTITUTIONAL_AUDIT_MONITORING_AND_INCIDENT_RESPONSE: "INSTITUTION",
  INSTITUTIONAL_DATABASE_MIGRATION_AND_BACKUP_RECOVERY: "INSTITUTION",
  INSTITUTIONAL_DATA_PROTECTION_AND_CLINICAL_GOVERNANCE: "INSTITUTION",
  INSTITUTIONAL_OPERATIONAL_OWNERSHIP_AND_SUPPORT: "INSTITUTION",
};

export interface ReleaseOperationalControlEvidence {
  controlId: ReleaseControlId;
  status: "VERIFIED" | "PENDING" | "REJECTED";
  authority: ReleaseControlAuthority;
  evidenceRef: string;
  evidenceDigest: string;
  verifiedBy: string;
  verifiedAt: string;
  expiresAt: string;
}

export interface InstitutionalReleaseApprovalEvidence {
  schemaVersion: "1.0";
  approvalId: string;
  decision: "APPROVED" | "REJECTED";
  authority: "INSTITUTIONAL_RELEASE_AUTHORITY";
  tenantId: string;
  organizationRef: string;
  facilityRefs: string[];
  registrationId: string;
  publisherRef: string;
  integrationRef: string;
  connectorVersion: string;
  artifactDigest: string;
  manifestDigest: string;
  authorizationId: string;
  capabilityIds: string[];
  approvedBy: string;
  approvedAt: string;
  expiresAt: string;
  evidenceRef: string;
  evidenceDigest: string;
}

export interface IntegrationReleaseReadinessInput {
  registration: unknown;
  manifest: unknown;
  manifestDigest: string;
  certification: unknown;
  authorization: unknown;
  preflight: unknown;
  operationalValidation: unknown;
  /** Must be read from the P77 repository under trusted server-side tenant scope. */
  sourceReceipt: unknown;
  /** Must be read from the P77 repository, in ascending sequence order. */
  importEvents: unknown;
  institutionalApproval: unknown;
  operationalControls: unknown;
  evaluatedAt: string;
}

export type ReleaseReadinessGateId =
  | "REGISTRATION"
  | "PUBLISHER_CERTIFICATION"
  | "INSTITUTIONAL_AUTHORIZATION"
  | "ONBOARDING_PREFLIGHT"
  | "TRUSTED_OPERATIONAL_VALIDATION"
  | "SOURCE_IMPORT_PERSISTENCE"
  | "INSTITUTIONAL_RELEASE_APPROVAL"
  | "OPERATIONAL_CONTROLS";

export type ReleaseReadinessIssue =
  | "EVALUATION_TIME_INVALID"
  | "REGISTRATION_INVALID"
  | "REGISTRATION_NOT_PRODUCTION"
  | "REGISTRATION_NOT_RELEASE_ELIGIBLE"
  | "MANIFEST_OR_CERTIFICATION_INVALID"
  | "PREFLIGHT_NOT_PASSED"
  | "PREFLIGHT_SCOPE_MISMATCH"
  | "INSTITUTIONAL_AUTHORIZATION_NOT_CURRENT"
  | "TRUSTED_OPERATIONAL_VALIDATION_FAILED"
  | "OPERATIONAL_BINDING_MISMATCH"
  | "SOURCE_RECEIPT_INVALID"
  | "SOURCE_RECEIPT_FINGERPRINT_MISMATCH"
  | "SOURCE_RECEIPT_SCOPE_MISMATCH"
  | "IMPORT_EVENT_CHAIN_INVALID"
  | "IMPORT_EVENT_FINGERPRINT_MISMATCH"
  | "IMPORT_NOT_COMMITTED"
  | "INSTITUTIONAL_APPROVAL_MISSING"
  | "INSTITUTIONAL_APPROVAL_INVALID"
  | "CONTROL_MISSING"
  | "CONTROL_DUPLICATE"
  | "CONTROL_UNKNOWN"
  | "CONTROL_NOT_VERIFIED"
  | "CONTROL_EVIDENCE_INVALID"
  | "CONTROL_AUTHORITY_MISMATCH";

export interface ReleaseReadinessEvidencePackage {
  schemaVersion: "1.0";
  packageDigest: string;
  evaluatedAt: string;
  decision: "READY_FOR_CONTROLLED_REVIEW" | "BLOCKED";
  productionActivationAllowed: false;
  scope: {
    registrationId: string;
    tenantId: string;
    organizationRef: string;
    facilityRefs: string[];
    publisherRef: string;
    integrationRef: string;
    connectorVersion: string;
    artifactDigest: string;
    manifestDigest: string;
    authorizationId: string;
    capabilityIds: string[];
  } | null;
  evidence: {
    registration: Record<string, unknown> | null;
    publisherCertification: Record<string, unknown> | null;
    institutionalAuthorization: Record<string, unknown> | null;
    onboardingPreflight: Record<string, unknown> | null;
    trustedOperationalValidation: Record<string, unknown> | null;
    persistedSourceImport: Record<string, unknown> | null;
    institutionalApproval: Record<string, unknown> | null;
    operationalControls: Array<Record<string, unknown>>;
  };
  gates: Array<{
    gateId: ReleaseReadinessGateId;
    status: "PASSED" | "BLOCKED";
    issueCodes: ReleaseReadinessIssue[];
  }>;
  issues: ReleaseReadinessIssue[];
  limitations: string[];
}

export interface IntegrationReleaseReadinessResult {
  ready: boolean;
  decision: "READY_FOR_CONTROLLED_REVIEW" | "BLOCKED";
  issues: ReleaseReadinessIssue[];
  gates: ReleaseReadinessEvidencePackage["gates"];
  operatorEvidencePackage: ReleaseReadinessEvidencePackage;
  /** Always false: P78 cannot override the P73 database activation guard. */
  productionActivationAllowed: false;
  evaluatedAt: string;
}

const GATE_ORDER: ReleaseReadinessGateId[] = [
  "REGISTRATION",
  "PUBLISHER_CERTIFICATION",
  "INSTITUTIONAL_AUTHORIZATION",
  "ONBOARDING_PREFLIGHT",
  "TRUSTED_OPERATIONAL_VALIDATION",
  "SOURCE_IMPORT_PERSISTENCE",
  "INSTITUTIONAL_RELEASE_APPROVAL",
  "OPERATIONAL_CONTROLS",
];
const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const nonBlank = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const validTime = (value: unknown): value is string =>
  nonBlank(value) && Number.isFinite(Date.parse(value));
const uniqueStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length > 0 &&
  value.every(nonBlank) && new Set(value).size === value.length;
const sameSet = (left: unknown, right: unknown): boolean =>
  Array.isArray(left) && Array.isArray(right) &&
  left.length === right.length &&
  left.every((value) => typeof value === "string" && right.includes(value)) &&
  right.every((value) => typeof value === "string" && left.includes(value));
const sameScope = (
  registration: IntegrationRegistration,
  binding: Record<string, unknown>,
): boolean =>
  binding.registrationId === registration.registrationId &&
  binding.tenantId === registration.tenantId &&
  binding.organizationRef === registration.organizationRef &&
  sameSet(binding.facilityRefs, registration.facilityRefs) &&
  binding.publisherRef === registration.publisherRef &&
  binding.integrationRef === registration.integrationRef &&
  binding.connectorVersion === registration.connectorVersion;

function canonical(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const record = value as Record<string, unknown>;
  return "{" + Object.keys(record).sort().map((key) =>
    JSON.stringify(key) + ":" + canonical(record[key])).join(",") + "}";
}
function sha256(value: unknown): string {
  return "sha256:" + createHash("sha256").update(canonical(value), "utf8").digest("hex");
}

/**
 * Evaluate a production registration without making or mutating any external
 * connection. All evidence objects must be resolved by trusted server adapters;
 * browser-supplied claims are not authoritative.
 */
export function evaluateIntegrationReleaseReadiness(
  input: IntegrationReleaseReadinessInput,
): IntegrationReleaseReadinessResult {
  const issues: ReleaseReadinessIssue[] = [];
  const gateIssues: Record<ReleaseReadinessGateId, ReleaseReadinessIssue[]> = {
    REGISTRATION: [],
    PUBLISHER_CERTIFICATION: [],
    INSTITUTIONAL_AUTHORIZATION: [],
    ONBOARDING_PREFLIGHT: [],
    TRUSTED_OPERATIONAL_VALIDATION: [],
    SOURCE_IMPORT_PERSISTENCE: [],
    INSTITUTIONAL_RELEASE_APPROVAL: [],
    OPERATIONAL_CONTROLS: [],
  };
  const add = (gate: ReleaseReadinessGateId, issue: ReleaseReadinessIssue): void => {
    if (!gateIssues[gate].includes(issue)) gateIssues[gate].push(issue);
    if (!issues.includes(issue)) issues.push(issue);
  };

  const now = input?.evaluatedAt;
  if (!validTime(now)) add("REGISTRATION", "EVALUATION_TIME_INVALID");

  const registration = isRecord(input?.registration)
    ? input.registration as unknown as IntegrationRegistration : undefined;
  if (!registration || validateIntegrationRegistration(registration).length) {
    add("REGISTRATION", "REGISTRATION_INVALID");
  } else {
    if (registration.environment !== "PRODUCTION") add("REGISTRATION", "REGISTRATION_NOT_PRODUCTION");
    if (registration.state !== "REGISTERED") add("REGISTRATION", "REGISTRATION_NOT_RELEASE_ELIGIBLE");
  }

  const manifestValidation = validateConnectorCapabilityManifest(input?.manifest);
  const manifest = isRecord(input?.manifest)
    ? input.manifest as unknown as ConnectorCapabilityManifest : undefined;
  const certification = isRecord(input?.certification)
    ? input.certification as unknown as PublisherCertificationRecord : undefined;
  const manifestDigest = input?.manifestDigest;
  if (!validTime(now) || !manifest || !manifestValidation.valid || !certification ||
      !nonBlank(manifestDigest) || !DIGEST_PATTERN.test(manifestDigest) ||
      !registration ||
      manifest.publisherRef !== registration.publisherRef ||
      manifest.integrationRef !== registration.integrationRef ||
      manifest.connectorVersion !== registration.connectorVersion ||
      !DIGEST_PATTERN.test(manifest.artifactDigest ?? "")) {
    add("PUBLISHER_CERTIFICATION", "MANIFEST_OR_CERTIFICATION_INVALID");
  } else {
    const preflightCandidate = isRecord(input?.preflight)
      ? input.preflight as unknown as IntegrationOnboardingPreflightResult : undefined;
    const capabilityIds = preflightCandidate?.binding?.capabilityIds;
    let certificationValid = false;
    try {
      certificationValid = uniqueStrings(capabilityIds) &&
        publisherCertificationMatches(certification, manifest, capabilityIds, now);
    } catch {
      certificationValid = false;
    }
    if (!certificationValid) add("PUBLISHER_CERTIFICATION", "MANIFEST_OR_CERTIFICATION_INVALID");
  }

  const preflight = isRecord(input?.preflight)
    ? input.preflight as unknown as IntegrationOnboardingPreflightResult : undefined;
  const preflightBinding = isRecord(preflight?.binding)
    ? preflight.binding as unknown as Record<string, unknown> : undefined;
  if (!preflight || preflight.valid !== true || preflight.status !== "PREFLIGHT_PASSED" ||
      preflight.productionActivationAllowed !== false || !preflightBinding ||
      !validTime(preflight.evaluatedAt) || !validTime(now) ||
      Date.parse(preflight.evaluatedAt) > Date.parse(now) ||
      Date.parse(now) - Date.parse(preflight.evaluatedAt) > 24 * 60 * 60 * 1000) {
    add("ONBOARDING_PREFLIGHT", "PREFLIGHT_NOT_PASSED");
  } else if (!registration || !sameScope(registration, preflightBinding) ||
      preflightBinding.artifactDigest !== (manifest as ConnectorCapabilityManifest | undefined)?.artifactDigest ||
      preflightBinding.manifestDigest !== manifestDigest ||
      preflightBinding.authorizationId !== (input?.authorization as InstitutionalConnectionAuthorization | undefined)?.authorizationId ||
      preflightBinding.certificationId !== (input?.certification as PublisherCertificationRecord | undefined)?.certificationId) {
    add("ONBOARDING_PREFLIGHT", "PREFLIGHT_SCOPE_MISMATCH");
  }

  const authorization = isRecord(input?.authorization)
    ? input.authorization as unknown as InstitutionalConnectionAuthorization : undefined;
  if (!authorization || !registration || !preflightBinding ||
      !uniqueStrings(preflightBinding.capabilityIds) || !validTime(now)) {
    add("INSTITUTIONAL_AUTHORIZATION", "INSTITUTIONAL_AUTHORIZATION_NOT_CURRENT");
  } else {
    let authorizationValid = false;
    try {
      authorizationValid = institutionalAuthorizationMatches(authorization, {
        tenantId: registration.tenantId,
        organizationRef: registration.organizationRef,
        facilityRefs: registration.facilityRefs,
        publisherRef: registration.publisherRef,
        integrationRef: registration.integrationRef,
        connectorVersion: registration.connectorVersion,
        artifactDigest: (manifest as ConnectorCapabilityManifest).artifactDigest,
        requiredCapabilityIds: preflightBinding.capabilityIds as string[],
      }, now);
    } catch {
      authorizationValid = false;
    }
    if (!authorizationValid ||
        authorization.authorizationId !== preflightBinding.authorizationId ||
        !Number.isSafeInteger(authorization.stateVersion) || authorization.stateVersion < 1) {
      add("INSTITUTIONAL_AUTHORIZATION", "INSTITUTIONAL_AUTHORIZATION_NOT_CURRENT");
    }
  }

  const operational = isRecord(input?.operationalValidation)
    ? input.operationalValidation as unknown as TrustedSandboxOperationalValidationResult : undefined;
  const operationalBinding = isRecord(operational?.binding)
    ? operational.binding as unknown as Record<string, unknown> : undefined;
  if (!operational || operational.valid !== true ||
      operational.status !== "TRUSTED_CONFORMANCE_PASSED" ||
      !Array.isArray(operational.issues) || operational.issues.length !== 0 ||
      operational.attestation?.valid !== true ||
      operational.conformance?.valid !== true ||
      !operationalBinding || !validTime(operational.evaluatedAt) ||
      !validTime(now) || Date.parse(operational.evaluatedAt) > Date.parse(now) ||
      Date.parse(now) - Date.parse(operational.evaluatedAt) > 24 * 60 * 60 * 1000) {
    add("TRUSTED_OPERATIONAL_VALIDATION", "TRUSTED_OPERATIONAL_VALIDATION_FAILED");
  } else if (!registration || !preflightBinding ||
      !sameScope(registration, operationalBinding) ||
      operationalBinding.authorizationId !== preflightBinding.authorizationId ||
      operationalBinding.artifactDigest !== preflightBinding.artifactDigest ||
      operationalBinding.executionId !== preflightBinding.executionId ||
      operationalBinding.receiptId !== preflightBinding.receiptId ||
      operationalBinding.verificationMode !== "TRANSACTIONAL_TRUST_AND_NONCE" ||
      operationalBinding.durableNonceConsumed !== true ||
      !nonBlank(operationalBinding.issuer) || !nonBlank(operationalBinding.runnerId) ||
      !nonBlank(operationalBinding.keyId) || !nonBlank(operationalBinding.audience) ||
      !DIGEST_PATTERN.test(String(operationalBinding.evidenceDigest ?? "")) ||
      operationalBinding.verifiedAt !== operational.evaluatedAt ||
      !validTime(operationalBinding.attestationIssuedAt) ||
      !validTime(operationalBinding.attestationExpiresAt) ||
      Date.parse(operationalBinding.attestationIssuedAt) > Date.parse(operationalBinding.verifiedAt as string) ||
      Date.parse(operationalBinding.attestationExpiresAt) < Date.parse(operationalBinding.verifiedAt as string)) {
    add("TRUSTED_OPERATIONAL_VALIDATION", "OPERATIONAL_BINDING_MISMATCH");
  }

  const receipt = isRecord(input?.sourceReceipt)
    ? input.sourceReceipt as unknown as NormalizedSourceReceipt : undefined;
  if (!receipt || validateSourceReceipt(receipt).length) {
    add("SOURCE_IMPORT_PERSISTENCE", "SOURCE_RECEIPT_INVALID");
  } else {
    try {
      if (receipt.receiptFingerprint !== sourceReceiptFingerprint(receipt)) {
        add("SOURCE_IMPORT_PERSISTENCE", "SOURCE_RECEIPT_FINGERPRINT_MISMATCH");
      }
    } catch {
      add("SOURCE_IMPORT_PERSISTENCE", "SOURCE_RECEIPT_FINGERPRINT_MISMATCH");
    }
    if (!registration || !authorization || !preflightBinding ||
        receipt.tenantId !== registration.tenantId ||
        receipt.integrationRegistrationId !== registration.registrationId ||
        receipt.connectionAuthorizationId !== authorization.authorizationId ||
        receipt.publisherRef !== registration.publisherRef ||
        receipt.integrationRef !== registration.integrationRef ||
        receipt.connectorVersion !== registration.connectorVersion ||
        receipt.artifactDigest !== (manifest as ConnectorCapabilityManifest | undefined)?.artifactDigest ||
        receipt.receiptId !== preflightBinding.receiptId ||
        !validTime(now) || !validTime(receipt.receivedAt) ||
        Date.parse(receipt.receivedAt) > Date.parse(now)) {
      add("SOURCE_IMPORT_PERSISTENCE", "SOURCE_RECEIPT_SCOPE_MISMATCH");
    }
  }

  const events = Array.isArray(input?.importEvents)
    ? input.importEvents as ImportEvent[] : [];
  let lifecycle: ImportLifecycleSnapshot | null = null;
  let eventChainValid = events.length === 3;
  let priorTime = receipt && validTime(receipt.receivedAt) ? Date.parse(receipt.receivedAt) : Number.NaN;
  const expectedEventTypes = ["RECEIPT_RECORDED", "TRANSPORT_VALIDATION_PASSED", "IMPORT_COMMITTED"];
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (!event || event.eventType !== expectedEventTypes[index] ||
        !receipt || event.tenantId !== receipt.tenantId ||
        event.importId !== receipt.importId || event.receiptId !== receipt.receiptId ||
        !validTime(event.occurredAt) || !validTime(now) ||
        Date.parse(event.occurredAt) > Date.parse(now) ||
        Date.parse(event.occurredAt) < priorTime) {
      eventChainValid = false;
    }
    try {
      if (!event || event.eventFingerprint !== importEventFingerprint(event)) {
        add("SOURCE_IMPORT_PERSISTENCE", "IMPORT_EVENT_FINGERPRINT_MISMATCH");
        eventChainValid = false;
      }
      lifecycle = nextImportLifecycleSnapshot(lifecycle, event);
    } catch {
      eventChainValid = false;
    }
    if (event && validTime(event.occurredAt)) priorTime = Date.parse(event.occurredAt);
  }
  if (!eventChainValid) add("SOURCE_IMPORT_PERSISTENCE", "IMPORT_EVENT_CHAIN_INVALID");
  if (lifecycle?.state !== "IMPORTED") add("SOURCE_IMPORT_PERSISTENCE", "IMPORT_NOT_COMMITTED");

  const approval = isRecord(input?.institutionalApproval)
    ? input.institutionalApproval as unknown as InstitutionalReleaseApprovalEvidence : undefined;
  if (!approval) {
    add("INSTITUTIONAL_RELEASE_APPROVAL", "INSTITUTIONAL_APPROVAL_MISSING");
  } else {
    const approvalValid =
      approval.schemaVersion === "1.0" &&
      approval.decision === "APPROVED" &&
      approval.authority === "INSTITUTIONAL_RELEASE_AUTHORITY" &&
      nonBlank(approval.approvalId) && nonBlank(approval.approvedBy) &&
      validTime(approval.approvedAt) && validTime(approval.expiresAt) && validTime(now) &&
      Date.parse(approval.approvedAt) <= Date.parse(now) &&
      Date.parse(approval.expiresAt) > Date.parse(now) &&
      nonBlank(approval.evidenceRef) && DIGEST_PATTERN.test(approval.evidenceDigest ?? "") &&
      !!registration && !!manifest && !!authorization && !!preflightBinding &&
      approval.tenantId === registration.tenantId &&
      approval.organizationRef === registration.organizationRef &&
      sameSet(approval.facilityRefs, registration.facilityRefs) &&
      approval.registrationId === registration.registrationId &&
      approval.publisherRef === registration.publisherRef &&
      approval.integrationRef === registration.integrationRef &&
      approval.connectorVersion === registration.connectorVersion &&
      approval.artifactDigest === manifest.artifactDigest &&
      approval.manifestDigest === manifestDigest &&
      approval.authorizationId === authorization.authorizationId &&
      sameSet(approval.capabilityIds, preflightBinding.capabilityIds);
    if (!approvalValid) add("INSTITUTIONAL_RELEASE_APPROVAL", "INSTITUTIONAL_APPROVAL_INVALID");
  }

  const rawControls = Array.isArray(input?.operationalControls) ? input.operationalControls : [];
  const controls = rawControls.filter(isRecord);
  if (controls.length !== rawControls.length) add("OPERATIONAL_CONTROLS", "CONTROL_EVIDENCE_INVALID");
  const seenControls = new Set<string>();
  for (const value of controls) {
    const controlId = value.controlId;
    if (typeof controlId !== "string" ||
        !REQUIRED_RELEASE_CONTROLS.includes(controlId as ReleaseControlId)) {
      add("OPERATIONAL_CONTROLS", "CONTROL_UNKNOWN");
      continue;
    }
    if (seenControls.has(controlId)) add("OPERATIONAL_CONTROLS", "CONTROL_DUPLICATE");
    seenControls.add(controlId);
    const expectedAuthority = CONTROL_AUTHORITY[controlId as ReleaseControlId];
    if (value.authority !== expectedAuthority) {
      add("OPERATIONAL_CONTROLS", "CONTROL_AUTHORITY_MISMATCH");
    }
    if (value.status !== "VERIFIED") add("OPERATIONAL_CONTROLS", "CONTROL_NOT_VERIFIED");
    if (!nonBlank(value.evidenceRef) || value.evidenceRef.length > 512 ||
        !DIGEST_PATTERN.test(String(value.evidenceDigest ?? "")) ||
        !nonBlank(value.verifiedBy) || !validTime(value.verifiedAt) ||
        !validTime(value.expiresAt) || !validTime(now) ||
        Date.parse(value.verifiedAt as string) > Date.parse(now) ||
        Date.parse(value.expiresAt as string) <= Date.parse(now)) {
      add("OPERATIONAL_CONTROLS", "CONTROL_EVIDENCE_INVALID");
    }
  }
  for (const requiredControl of REQUIRED_RELEASE_CONTROLS) {
    if (!seenControls.has(requiredControl)) add("OPERATIONAL_CONTROLS", "CONTROL_MISSING");
  }

  const gates = GATE_ORDER.map((gateId) => ({
    gateId,
    status: gateIssues[gateId].length === 0 ? "PASSED" as const : "BLOCKED" as const,
    issueCodes: [...gateIssues[gateId]],
  }));
  const ready = issues.length === 0;
  const decision = ready ? "READY_FOR_CONTROLLED_REVIEW" as const : "BLOCKED" as const;

  // Deliberately construct an allow-listed package. Never serialize raw auth,
  // credential locator, source-record, patient, or connector-payload objects.
  const packageBody = {
    schemaVersion: "1.0" as const,
    evaluatedAt: validTime(now) ? now : "",
    decision,
    productionActivationAllowed: false as const,
    scope: registration && manifest && preflightBinding && authorization ? {
      registrationId: registration.registrationId,
      tenantId: registration.tenantId,
      organizationRef: registration.organizationRef,
      facilityRefs: [...registration.facilityRefs].sort(),
      publisherRef: registration.publisherRef,
      integrationRef: registration.integrationRef,
      connectorVersion: registration.connectorVersion,
      artifactDigest: manifest.artifactDigest,
      manifestDigest: nonBlank(manifestDigest) ? manifestDigest : "",
      authorizationId: authorization.authorizationId,
      capabilityIds: [...(preflightBinding.capabilityIds as string[])].sort(),
    } : null,
    evidence: {
      registration: registration ? {
        registrationId: registration.registrationId,
        state: registration.state,
        stateVersion: registration.stateVersion,
        environment: registration.environment,
        createdAt: registration.createdAt,
      } : null,
      publisherCertification: certification && preflightBinding ? {
        certificationId: certification.certificationId,
        status: certification.status,
        evidenceRef: certification.evidenceRef,
        manifestDigest: certification.manifestDigest,
        expiresAt: certification.expiresAt,
      } : null,
      institutionalAuthorization: authorization ? {
        authorizationId: authorization.authorizationId,
        status: authorization.status,
        stateVersion: authorization.stateVersion,
        evidenceRef: authorization.evidenceRef,
        effectiveAt: authorization.effectiveAt,
        expiresAt: authorization.expiresAt,
      } : null,
      onboardingPreflight: preflight && preflightBinding ? {
        status: preflight.status,
        evaluatedAt: preflight.evaluatedAt,
        executionId: preflightBinding.executionId,
        receiptId: preflightBinding.receiptId,
      } : null,
      trustedOperationalValidation: operational && operationalBinding ? {
        status: operational.status,
        evaluatedAt: operational.evaluatedAt,
        executionId: operationalBinding.executionId,
        receiptId: operationalBinding.receiptId,
        issuer: operationalBinding.issuer,
        runnerId: operationalBinding.runnerId,
        keyId: operationalBinding.keyId,
        evidenceDigest: operationalBinding.evidenceDigest,
        verificationMode: operationalBinding.verificationMode,
        durableNonceConsumed: operationalBinding.durableNonceConsumed,
      } : null,
      persistedSourceImport: receipt ? {
        receiptId: receipt.receiptId,
        importId: receipt.importId,
        receiptFingerprint: receipt.receiptFingerprint,
        payloadDigest: receipt.payloadDigest,
        receivedAt: receipt.receivedAt,
        coverage: {
          retrievalMode: receipt.coverage?.retrievalMode,
          completeness: receipt.coverage?.completeness,
          limitationCodes: Array.isArray(receipt.coverage?.limitationCodes)
            ? [...receipt.coverage.limitationCodes].sort() : [],
        },
        events: events.filter((event) => isRecord(event)).map((event) => ({
          eventId: event.eventId,
          sequence: event.sequence,
          eventType: event.eventType,
          occurredAt: event.occurredAt,
          eventFingerprint: event.eventFingerprint,
        })),
      } : null,
      institutionalApproval: approval ? {
        approvalId: approval.approvalId,
        decision: approval.decision,
        authority: approval.authority,
        approvedBy: approval.approvedBy,
        approvedAt: approval.approvedAt,
        expiresAt: approval.expiresAt,
        evidenceRef: approval.evidenceRef,
        evidenceDigest: approval.evidenceDigest,
      } : null,
      operationalControls: controls.map((control) => ({
        controlId: control.controlId,
        status: control.status,
        authority: control.authority,
        evidenceRef: control.evidenceRef,
        evidenceDigest: control.evidenceDigest,
        verifiedBy: control.verifiedBy,
        verifiedAt: control.verifiedAt,
        expiresAt: control.expiresAt,
      })).sort((a, b) => String(a.controlId).localeCompare(String(b.controlId))),
    },
    gates,
    issues: [...issues],
    limitations: [
      "This is a read-only release-readiness decision; it is not an activation command or production deployment.",
      "The P73 database-level production activation guard remains authoritative and is not overridden by this package.",
      "Evidence references and operator identities must be resolved by trusted server-side adapters; caller-supplied or browser claims are not authoritative.",
      "A signed sandbox statement and passing conformance report do not prove actual host integrity, isolation enforcement, source authenticity, data completeness, or clinical correctness.",
      "No credential values, payload bytes, patient data, live source endpoint, chart write, or autonomous clinical decision is included or enabled.",
    ],
  };
  const operatorEvidencePackage: ReleaseReadinessEvidencePackage = Object.freeze({
    ...packageBody,
    packageDigest: sha256(packageBody),
  });

  return {
    ready,
    decision,
    issues: [...issues],
    gates,
    operatorEvidencePackage,
    productionActivationAllowed: false,
    evaluatedAt: validTime(now) ? now : "",
  };
}
