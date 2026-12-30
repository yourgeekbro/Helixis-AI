/**
 * P75: deterministic aggregate integration onboarding preflight.
 *
 * Consumes immutable control-plane records and an offline synthetic sandbox report.
 * It does not establish runner trust, retrieve credentials, connect to a source,
 * execute connector code, persist receipts, or activate a registration.
 */
import {
  ConnectorCapabilityManifest,
  PublisherCertificationRecord,
  validateConnectorCapabilityManifest,
  publisherCertificationMatches,
} from "./connector-certification";
import {
  InstitutionalConnectionAuthorization,
  institutionalAuthorizationMatches,
} from "./connection-authorization";
import { IntegrationRegistration, validateIntegrationRegistration } from "./integration-registry";
import {
  SandboxConformancePolicy,
  SandboxConformanceResult,
  SandboxExecutionEvidence,
  evaluateSandboxConformance,
} from "./sandbox-conformance";

const digestPattern = /^sha256:[a-f0-9]{64}$/;
const nonBlank = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;
const uniqueNonBlank = (values: unknown): values is string[] =>
  Array.isArray(values) && values.length > 0 &&
  values.every(nonBlank) && new Set(values).size === values.length;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export type IntegrationOnboardingPreflightIssue =
  | "REGISTRATION_INVALID"
  | "REGISTRATION_NOT_ELIGIBLE"
  | "REGISTRATION_SCOPE_MISMATCH"
  | "MANIFEST_INVALID"
  | "MANIFEST_DIGEST_INVALID"
  | "CERTIFICATION_INVALID"
  | "AUTHORIZATION_INVALID"
  | "CAPABILITY_GRANTS_INVALID"
  | "CAPABILITY_GRANT_ESCALATION"
  | "PREFLIGHT_TIME_INVALID"
  | "SANDBOX_POLICY_INVALID"
  | "SANDBOX_CONFORMANCE_FAILED";

export interface IntegrationOnboardingPreflightInput {
  registration: unknown;
  manifest: unknown;
  /** Digest resolved from the immutable manifest submission/registry, not browser input. */
  manifestDigest: string;
  certification: unknown;
  authorization: unknown;
  sandboxEvidence: unknown;
  evaluatedAt: string;
  sandboxPolicy: SandboxConformancePolicy;
}

export interface IntegrationOnboardingPreflightBinding {
  registrationId: string;
  tenantId: string;
  organizationRef: string;
  facilityRefs: string[];
  publisherRef: string;
  integrationRef: string;
  connectorVersion: string;
  artifactDigest: string;
  manifestDigest: string;
  certificationId: string;
  authorizationId: string;
  capabilityIds: string[];
  executionId: string;
  receiptId: string;
}

export interface IntegrationOnboardingPreflightResult {
  valid: boolean;
  status: "PREFLIGHT_PASSED" | "BLOCKED";
  issues: IntegrationOnboardingPreflightIssue[];
  binding: IntegrationOnboardingPreflightBinding | null;
  sandboxConformance: SandboxConformanceResult | null;
  evaluatedAt: string;
  /** Deliberately false: P75 never authorizes or performs production activation. */
  productionActivationAllowed: false;
}

/**
 * Evaluate the exact capability set granted by the institution, rather than
 * requiring every capability declared or platform-certified for the artifact.
 */
export function evaluateIntegrationOnboardingPreflight(
  input: IntegrationOnboardingPreflightInput,
): IntegrationOnboardingPreflightResult {
  const issues: IntegrationOnboardingPreflightIssue[] = [];
  const add = (issue: IntegrationOnboardingPreflightIssue): void => {
    if (!issues.includes(issue)) issues.push(issue);
  };
  const evaluatedAtValid = nonBlank(input?.evaluatedAt) &&
    Number.isFinite(Date.parse(input.evaluatedAt));
  if (!evaluatedAtValid) add("PREFLIGHT_TIME_INVALID");

  if (!isRecord(input?.registration)) add("REGISTRATION_INVALID");
  const registration = input?.registration as IntegrationRegistration | undefined;
  if (registration && validateIntegrationRegistration(registration).length) add("REGISTRATION_INVALID");
  if (registration && !["REGISTERED", "ACTIVE"].includes(registration.state)) {
    add("REGISTRATION_NOT_ELIGIBLE");
  }

  const manifestValidation = validateConnectorCapabilityManifest(input?.manifest);
  if (!manifestValidation.valid) add("MANIFEST_INVALID");
  const manifest = input?.manifest as ConnectorCapabilityManifest | undefined;
  if (!nonBlank(input?.manifestDigest) || !digestPattern.test(input.manifestDigest)) {
    add("MANIFEST_DIGEST_INVALID");
  }

  if (!isRecord(input?.certification)) add("CERTIFICATION_INVALID");
  const certification = input?.certification as PublisherCertificationRecord | undefined;
  if (!isRecord(input?.authorization)) add("AUTHORIZATION_INVALID");
  const authorization = input?.authorization as InstitutionalConnectionAuthorization | undefined;

  let capabilityGrantsValid = !!authorization && Array.isArray(authorization.capabilityGrants) &&
    authorization.capabilityGrants.length > 0;
  const requiredCapabilityIds: string[] = capabilityGrantsValid
    ? authorization!.capabilityGrants.map((grant) => grant?.capabilityId)
    : [];
  if (!capabilityGrantsValid || !uniqueNonBlank(requiredCapabilityIds)) {
    capabilityGrantsValid = false;
    add("CAPABILITY_GRANTS_INVALID");
  }

  if (manifestValidation.valid && manifest && capabilityGrantsValid && authorization) {
    const declarations = new Map(manifest.capabilities.map((capability) => [capability.capabilityId, capability]));
    for (const grant of authorization.capabilityGrants) {
      const declared = declarations.get(grant.capabilityId);
      if (!declared) {
        capabilityGrantsValid = false;
        add("CAPABILITY_GRANT_ESCALATION");
        continue;
      }
      const validArrays = uniqueNonBlank(grant.scopes) && uniqueNonBlank(grant.resourceTypes) &&
        uniqueNonBlank(grant.authMethods);
      if (!validArrays || !grant.scopes.every((scope) => declared.scopes.includes(scope)) ||
          !grant.resourceTypes.every((resource) => declared.resourceTypes.includes(resource)) ||
          !grant.authMethods.every((method) => declared.authMethods.includes(method))) {
        capabilityGrantsValid = false;
        add("CAPABILITY_GRANT_ESCALATION");
      }
    }
  }

  if (registration && manifest && manifestValidation.valid &&
      (registration.publisherRef !== manifest.publisherRef ||
       registration.integrationRef !== manifest.integrationRef ||
       registration.connectorVersion !== manifest.connectorVersion)) {
    add("REGISTRATION_SCOPE_MISMATCH");
  }

  const authorizationShapeValid = !!authorization &&
    nonBlank(authorization.authorizationId) && Array.isArray(authorization.facilityRefs) &&
    authorization.facilityRefs.every(nonBlank) && Array.isArray(authorization.capabilityGrants) &&
    nonBlank(authorization.effectiveAt) && nonBlank(authorization.expiresAt);
  if (!authorizationShapeValid) add("AUTHORIZATION_INVALID");
  if (registration && authorizationShapeValid && manifest && manifestValidation.valid) {
    const exactRegistrationScope =
      authorization!.tenantId === registration.tenantId &&
      authorization!.organizationRef === registration.organizationRef &&
      authorization!.facilityRefs.length === registration.facilityRefs.length &&
      registration.facilityRefs.every((facility) => authorization!.facilityRefs.includes(facility)) &&
      authorization!.publisherRef === registration.publisherRef &&
      authorization!.integrationRef === registration.integrationRef &&
      authorization!.connectorVersion === registration.connectorVersion &&
      authorization!.artifactDigest === manifest.artifactDigest;
    if (!exactRegistrationScope) add("REGISTRATION_SCOPE_MISMATCH");
  }

  const certificationShapeValid = !!certification &&
    nonBlank(certification.certificationId) && nonBlank(certification.submissionId) &&
    nonBlank(certification.publisherRef) && nonBlank(certification.integrationRef) &&
    nonBlank(certification.connectorVersion) && nonBlank(certification.artifactDigest) &&
    nonBlank(certification.manifestDigest) && Array.isArray(certification.certifiedCapabilityIds) &&
    certification.certifiedCapabilityIds.every(nonBlank) && nonBlank(certification.expiresAt);
  if (!certificationShapeValid) add("CERTIFICATION_INVALID");
  if (certificationShapeValid && manifest && manifestValidation.valid && evaluatedAtValid &&
      nonBlank(input.manifestDigest) && digestPattern.test(input.manifestDigest)) {
    const exactCertification =
      certification!.manifestDigest === input.manifestDigest &&
      publisherCertificationMatches(certification!, manifest, requiredCapabilityIds, input.evaluatedAt);
    if (!exactCertification) add("CERTIFICATION_INVALID");
  }

  if (authorizationShapeValid && registration && manifest && manifestValidation.valid &&
      capabilityGrantsValid && evaluatedAtValid) {
    const exactAuthorization = institutionalAuthorizationMatches(authorization!, {
      tenantId: registration.tenantId,
      organizationRef: registration.organizationRef,
      facilityRefs: registration.facilityRefs,
      publisherRef: registration.publisherRef,
      integrationRef: registration.integrationRef,
      connectorVersion: registration.connectorVersion,
      artifactDigest: manifest.artifactDigest,
      requiredCapabilityIds,
    }, input.evaluatedAt);
    if (!exactAuthorization) add("AUTHORIZATION_INVALID");
  }

  const policyValid = !!input?.sandboxPolicy &&
    Number.isSafeInteger(input.sandboxPolicy.maxDurationMs) && input.sandboxPolicy.maxDurationMs > 0 &&
    Number.isSafeInteger(input.sandboxPolicy.maxMemoryLimitMb) && input.sandboxPolicy.maxMemoryLimitMb > 0 &&
    Array.isArray(input.sandboxPolicy.allowedOutboundHosts) &&
    input.sandboxPolicy.allowedOutboundHosts.every(nonBlank) &&
    new Set(input.sandboxPolicy.allowedOutboundHosts).size === input.sandboxPolicy.allowedOutboundHosts.length;
  if (!policyValid) add("SANDBOX_POLICY_INVALID");

  let sandboxConformance: SandboxConformanceResult | null = null;
  if (manifest && manifestValidation.valid && registration && authorizationShapeValid &&
      capabilityGrantsValid && policyValid && evaluatedAtValid) {
    try {
      sandboxConformance = evaluateSandboxConformance(
      manifest,
      certification,
      authorization,
      {
        tenantId: registration.tenantId,
        organizationRef: registration.organizationRef,
        facilityRefs: registration.facilityRefs,
        publisherRef: registration.publisherRef,
        integrationRef: registration.integrationRef,
        connectorVersion: registration.connectorVersion,
        artifactDigest: manifest.artifactDigest,
        registrationId: registration.registrationId,
        requiredCapabilityIds,
      },
      input.sandboxEvidence,
      input.evaluatedAt,
      input.sandboxPolicy,
      );
    } catch {
      sandboxConformance = {
        valid: false,
        issues: ["EXECUTION_EVIDENCE_INVALID"],
        checkedCapabilityIds: [...requiredCapabilityIds],
        observedCapabilityIds: [],
      };
    }
    if (!sandboxConformance.valid) add("SANDBOX_CONFORMANCE_FAILED");
  }

  const evidence = input?.sandboxEvidence as SandboxExecutionEvidence | undefined;
  const canBind = issues.length === 0 && !!registration && !!manifest && !!certification && !!authorization &&
    !!evidence && !!evidence.receipt && !!sandboxConformance;
  const binding: IntegrationOnboardingPreflightBinding | null = canBind ? Object.freeze({
    registrationId: registration!.registrationId,
    tenantId: registration!.tenantId,
    organizationRef: registration!.organizationRef,
    facilityRefs: [...registration!.facilityRefs].sort(),
    publisherRef: manifest!.publisherRef,
    integrationRef: manifest!.integrationRef,
    connectorVersion: manifest!.connectorVersion,
    artifactDigest: manifest!.artifactDigest,
    manifestDigest: input.manifestDigest,
    certificationId: certification!.certificationId,
    authorizationId: authorization!.authorizationId,
    capabilityIds: [...requiredCapabilityIds].sort(),
    executionId: evidence!.executionId,
    receiptId: evidence!.receipt.receiptId,
  }) : null;

  return Object.freeze({
    valid: issues.length === 0,
    status: issues.length === 0 ? "PREFLIGHT_PASSED" : "BLOCKED",
    issues: [...issues],
    binding,
    sandboxConformance,
    evaluatedAt: typeof input?.evaluatedAt === "string" ? input.evaluatedAt : "",
    productionActivationAllowed: false,
  });
}
