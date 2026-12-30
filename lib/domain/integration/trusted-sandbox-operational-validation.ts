/**
 * P76: trusted operational validation for offline sandbox execution evidence.
 *
 * Requires the transactional P45 trust-registry verifier. Signature verification
 * and durable nonce consumption happen before P43 conformance is evaluated.
 * This module never executes connector artifacts or contacts a source system.
 */
import {
  PublisherCertificationRecord,
  ConnectorCapabilityManifest,
  publisherCertificationMatches,
  validateConnectorCapabilityManifest,
} from "./connector-certification";
import {
  InstitutionalConnectionAuthorization,
  institutionalAuthorizationMatches,
} from "./connection-authorization";
import {
  SandboxExpectedScope,
  SandboxConformancePolicy,
  SandboxConformanceResult,
  SandboxExecutionEvidence,
  evaluateSandboxConformance,
} from "./sandbox-conformance";
import {
  SandboxAttestationExpected,
  SandboxAttestationVerification,
} from "./sandbox-runner-attestation";

export interface TransactionalSandboxAttestationTrustService {
  readonly verificationMode: "TRANSACTIONAL_TRUST_AND_NONCE";
  verifyAttestation(
    input: unknown,
    expected: SandboxAttestationExpected,
  ): Promise<SandboxAttestationVerification>;
}

export interface TrustedSandboxOperationalValidationInput {
  manifest: unknown;
  certification: unknown;
  authorization: unknown;
  expected: SandboxExpectedScope & { registrationId: string };
  evidence: unknown;
  signedAttestation: unknown;
  audience: string;
  now: string;
  maxAttestationTtlMs: number;
  maxClockSkewMs: number;
  conformancePolicy: SandboxConformancePolicy;
}

export type TrustedSandboxOperationalValidationIssue =
  | "OPERATIONAL_SCOPE_INVALID"
  | "ATTESTATION_REJECTED"
  | "SANDBOX_CONFORMANCE_FAILED";

export interface TrustedSandboxOperationalBinding {
  registrationId: string;
  tenantId: string;
  organizationRef: string;
  facilityRefs: string[];
  authorizationId: string;
  publisherRef: string;
  integrationRef: string;
  connectorVersion: string;
  artifactDigest: string;
  executionId: string;
  receiptId: string;
  issuer: string;
  runnerId: string;
  keyId: string;
  audience: string;
  evidenceDigest: string;
  attestationIssuedAt: string;
  attestationExpiresAt: string;
  verifiedAt: string;
  durableNonceConsumed: true;
  verificationMode: "TRANSACTIONAL_TRUST_AND_NONCE";
}

export interface TrustedSandboxOperationalValidationResult {
  valid: boolean;
  status: "TRUSTED_CONFORMANCE_PASSED" | "BLOCKED";
  issues: TrustedSandboxOperationalValidationIssue[];
  attestation: SandboxAttestationVerification;
  conformance: SandboxConformanceResult | null;
  binding: TrustedSandboxOperationalBinding | null;
  evaluatedAt: string;
}

const nonBlank = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;
const uniqueNonBlank = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length > 0 &&
  value.every(nonBlank) && new Set(value).size === value.length;

/**
 * Verify signed runner identity through the trusted platform registry and
 * durable nonce store, then evaluate the exact authorized capability subset.
 * A caller-supplied key list or in-memory nonce store cannot satisfy this contract.
 */
export async function validateTrustedSandboxOperationalEvidence(
  input: TrustedSandboxOperationalValidationInput,
  trustService: TransactionalSandboxAttestationTrustService,
): Promise<TrustedSandboxOperationalValidationResult> {
  const issues: TrustedSandboxOperationalValidationIssue[] = [];
  const add = (issue: TrustedSandboxOperationalValidationIssue): void => {
    if (!issues.includes(issue)) issues.push(issue);
  };
  const e = input?.expected;
  const evidence = input?.evidence as SandboxExecutionEvidence | undefined;
  const authorization = input?.authorization as InstitutionalConnectionAuthorization | undefined;
  const manifest = input?.manifest as ConnectorCapabilityManifest | undefined;
  const certification = input?.certification as PublisherCertificationRecord | undefined;
  const scopeValid = !!e && nonBlank(e.registrationId) && nonBlank(e.tenantId) &&
    nonBlank(e.organizationRef) && uniqueNonBlank(e.facilityRefs) &&
    nonBlank(e.publisherRef) && nonBlank(e.integrationRef) && nonBlank(e.connectorVersion) &&
    /^sha256:[a-f0-9]{64}$/.test(e.artifactDigest) &&
    nonBlank(input.audience) && nonBlank(input.now) && Number.isFinite(Date.parse(input.now)) &&
    Number.isSafeInteger(input.maxAttestationTtlMs) && input.maxAttestationTtlMs > 0 &&
    Number.isSafeInteger(input.maxClockSkewMs) && input.maxClockSkewMs >= 0 &&
    !!input.conformancePolicy &&
    Number.isSafeInteger(input.conformancePolicy.maxDurationMs) && input.conformancePolicy.maxDurationMs > 0 &&
    Number.isSafeInteger(input.conformancePolicy.maxMemoryLimitMb) && input.conformancePolicy.maxMemoryLimitMb > 0 &&
    Array.isArray(input.conformancePolicy.allowedOutboundHosts) &&
    input.conformancePolicy.allowedOutboundHosts.every(nonBlank);
  const trustServiceValid = trustService?.verificationMode === "TRANSACTIONAL_TRUST_AND_NONCE" &&
    typeof trustService.verifyAttestation === "function";
  if (!scopeValid || !trustServiceValid || !e || !evidence || !authorization || !manifest || !certification) {
    add("OPERATIONAL_SCOPE_INVALID");
    return {
      valid:false,status:"BLOCKED",issues,attestation:{valid:false,reason:"ATTESTATION_INVALID"},
      conformance:null,binding:null,evaluatedAt:typeof input?.now==="string"?input.now:"",
    };
  }

  const expectedAttestation: SandboxAttestationExpected = {
    audience:input.audience,
    executionId:evidence.executionId,
    artifactDigest:e.artifactDigest,
    evidence,
    now:input.now,
    maxAttestationTtlMs:input.maxAttestationTtlMs,
    maxClockSkewMs:input.maxClockSkewMs,
  };
  let attestation: SandboxAttestationVerification;
  try {
    attestation = await trustService.verifyAttestation(input.signedAttestation,expectedAttestation);
  } catch {
    attestation = {valid:false,reason:"TRUST_STORE_UNAVAILABLE"};
  }
  if (!attestation.valid) {
    add("ATTESTATION_REJECTED");
    return {
      valid:false,status:"BLOCKED",issues,attestation,conformance:null,binding:null,evaluatedAt:input.now,
    };
  }

  const capabilityIds = Array.isArray(authorization.capabilityGrants)
    ? authorization.capabilityGrants.map((grant) =>
        grant && typeof grant === "object" ? grant.capabilityId : "")
    : [];
  const manifestValid = validateConnectorCapabilityManifest(manifest).valid;
  const declarations = manifestValid
    ? new Map(manifest.capabilities.map((capability) => [capability.capabilityId, capability]))
    : new Map();
  const grantsValid = uniqueNonBlank(capabilityIds) &&
    authorization.capabilityGrants.every((grant) => {
      if (!grant || typeof grant !== "object" || !nonBlank(grant.capabilityId)) return false;
      const declared = declarations.get(grant.capabilityId);
      return !!declared &&
        uniqueNonBlank(grant.scopes) && uniqueNonBlank(grant.resourceTypes) && uniqueNonBlank(grant.authMethods) &&
        grant.scopes.every((scope) => declared.scopes.includes(scope)) &&
        grant.resourceTypes.every((resource) => declared.resourceTypes.includes(resource)) &&
        grant.authMethods.every((method) => declared.authMethods.includes(method));
    });
  let certificationValid = false;
  let authorizationValid = false;
  try {
    certificationValid = manifestValid && grantsValid &&
      publisherCertificationMatches(certification,manifest,capabilityIds,input.now);
    authorizationValid = grantsValid && institutionalAuthorizationMatches(authorization,{
      tenantId:e.tenantId,organizationRef:e.organizationRef,facilityRefs:e.facilityRefs,
      publisherRef:e.publisherRef,integrationRef:e.integrationRef,connectorVersion:e.connectorVersion,
      artifactDigest:e.artifactDigest,requiredCapabilityIds:capabilityIds,
    },input.now);
  } catch {
    certificationValid = false;
    authorizationValid = false;
  }
  if (!certificationValid || !authorizationValid) {
    add("OPERATIONAL_SCOPE_INVALID");
    return {
      valid:false,status:"BLOCKED",issues,attestation:{valid:false,reason:"ATTESTATION_INVALID"},
      conformance:null,binding:null,evaluatedAt:input.now,
    };
  }
  let conformance: SandboxConformanceResult;
  try {
    conformance = evaluateSandboxConformance(
      manifest,
      certification,
      authorization,
      {...e,requiredCapabilityIds:capabilityIds},
      evidence,
      input.now,
      input.conformancePolicy,
    );
  } catch {
    conformance = {
      valid:false,issues:["EXECUTION_EVIDENCE_INVALID"],
      checkedCapabilityIds:capabilityIds,observedCapabilityIds:[],
    };
  }
  if (!conformance.valid) add("SANDBOX_CONFORMANCE_FAILED");

  const canBind = issues.length === 0 && !!evidence.receipt && nonBlank(evidence.executionId) &&
    nonBlank(evidence.receipt.receiptId);
  const binding: TrustedSandboxOperationalBinding | null = canBind ? Object.freeze({
    registrationId:e.registrationId,
    tenantId:e.tenantId,
    organizationRef:e.organizationRef,
    facilityRefs:[...e.facilityRefs].sort(),
    authorizationId:authorization.authorizationId,
    publisherRef:e.publisherRef,
    integrationRef:e.integrationRef,
    connectorVersion:e.connectorVersion,
    artifactDigest:e.artifactDigest,
    executionId:evidence.executionId,
    receiptId:evidence.receipt.receiptId,
    issuer:attestation.issuer,
    runnerId:attestation.runnerId,
    keyId:attestation.keyId,
    audience:input.audience,
    evidenceDigest:attestation.evidenceDigest,
    attestationIssuedAt:(input.signedAttestation as {payload:{issuedAt:string}}).payload.issuedAt,
    attestationExpiresAt:(input.signedAttestation as {payload:{expiresAt:string}}).payload.expiresAt,
    verifiedAt:input.now,
    durableNonceConsumed:true,
    verificationMode:"TRANSACTIONAL_TRUST_AND_NONCE",
  }) : null;

  return {
    valid:issues.length===0,
    status:issues.length===0?"TRUSTED_CONFORMANCE_PASSED":"BLOCKED",
    issues,
    attestation,
    conformance,
    binding,
    evaluatedAt:input.now,
  };
}
