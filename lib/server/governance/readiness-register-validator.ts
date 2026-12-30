export type ReadinessDecision =
  | "BLOCKED"
  | "CONDITIONAL"
  | "READY_FOR_INSTITUTIONAL_REVIEW"
  | "INSTITUTIONALLY_APPROVED";

export interface ReadinessValidationIssue {
  code: string;
  path: string;
  message: string;
}

export interface ReadinessValidationResult {
  declaredDecision: ReadinessDecision;
  computedDecision: ReadinessDecision;
  consistent: boolean;
  issues: ReadinessValidationIssue[];
}

const REQUIRED_APPROVALS = [
  "SERVICE_OWNER",
  "SECURITY",
  "PRIVACY",
  "CLINICAL_GOVERNANCE",
  "INFRASTRUCTURE",
] as const;

const ALL_APPROVALS = [...REQUIRED_APPROVALS, "INSTITUTIONAL_AUTHORITY"] as const;

const REQUIRED_GATE_IDS = ["TELEMETRY_AVAILABILITY", "QUEUE_CAPACITY", "EVENT_LOSS_ACCOUNTING", "EXPORTER_RECOVERY", "RETENTION_AND_DELETION", "ACCESS_CONTROL", "TRANSPORT_AND_STORAGE", "CLINICAL_AUDIT_DEPENDENCY", "PRE_MEMBERSHIP_AUDIT_DEPENDENCY", "MONITORING_AND_INCIDENT_RESPONSE", "RESILIENCE_AND_RECOVERY", "IDENTITY_PROVIDER", "TENANT_MEMBERSHIP", "SUBJECT_ACCESS", "DEPLOYMENT_EVIDENCE", "INSTITUTIONAL_AUTHORIZATION"] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidTimestamp(value: unknown): value is string {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

function isValidDate(value: unknown): value is string {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

/**
 * Computes a readiness decision from register evidence.
 * It does not verify evidence authenticity, signatures, approver authority,
 * or institutional policy; those remain responsibilities of the controlled
 * institutional evidence system.
 */
export function validateReadinessRegister(
  input: unknown,
  now: Date = new Date(),
): ReadinessValidationResult {
  const issues: ReadinessValidationIssue[] = [];
  const add = (code: string, path: string, message: string) => issues.push({ code, path, message });

  if (!isObject(input)) {
    return {
      declaredDecision: "BLOCKED",
      computedDecision: "BLOCKED",
      consistent: false,
      issues: [{ code: "REGISTER_INVALID", path: "$", message: "Register must be an object." }],
    };
  }

  const decisions: ReadinessDecision[] = [
    "BLOCKED", "CONDITIONAL", "READY_FOR_INSTITUTIONAL_REVIEW", "INSTITUTIONALLY_APPROVED",
  ];
  const declaredDecision = decisions.includes(input.decision as ReadinessDecision)
    ? input.decision as ReadinessDecision
    : "BLOCKED";
  if (!decisions.includes(input.decision as ReadinessDecision)) {
    add("DECISION_INVALID", "decision", "Declared decision is not recognized.");
  }

  if (!Array.isArray(input.gates) || !Array.isArray(input.approvals) || !Array.isArray(input.openRisks)) {
    add("REGISTER_COLLECTIONS_INVALID", "$", "Gates, approvals, and openRisks must be arrays.");
    return { declaredDecision, computedDecision: "BLOCKED", consistent: false, issues };
  }

  const approvals = new Map<string, Record<string, unknown>>();
  let approvalRecordsValid = true;
  for (const [index, raw] of input.approvals.entries()) {
    if (!isObject(raw) || typeof raw.role !== "string") {
      approvalRecordsValid = false;
      add("APPROVAL_INVALID", `approvals[${index}]`, "Approval entry or role is invalid.");
      continue;
    }
    if (approvals.has(raw.role)) {
      approvalRecordsValid = false;
      add("APPROVAL_DUPLICATE", `approvals[${index}].role`, "Approval roles must be unique.");
      continue;
    }
    approvals.set(raw.role, raw);
    if (raw.status === "APPROVED") {
      if (typeof raw.approverRef !== "string" || raw.approverRef.trim() === "" ||
          !isValidTimestamp(raw.approvedAt) ||
          typeof raw.scope !== "string" || raw.scope.trim() === "") {
      approvalRecordsValid = false;
        add("APPROVAL_EVIDENCE_INCOMPLETE", "approvals[" + index + "]", "Approved entries require approver reference, valid timestamp, and scope.");
      } else {
        if (Date.parse(raw.approvedAt) > now.getTime()) {
      approvalRecordsValid = false;
          add("APPROVAL_TIMESTAMP_FUTURE", "approvals[" + index + "].approvedAt", "Approval timestamp cannot be in the future.");
        }
        if (raw.approvalExpiresAt !== null && raw.approvalExpiresAt !== undefined &&
            (!isValidTimestamp(raw.approvalExpiresAt) || Date.parse(raw.approvalExpiresAt) <= now.getTime() || Date.parse(raw.approvalExpiresAt) <= Date.parse(raw.approvedAt))) {
      approvalRecordsValid = false;
          add("APPROVAL_EXPIRED_OR_INVALID", "approvals[" + index + "].approvalExpiresAt", "Approval expiry must be valid, after approval, and later than the current time.");
        }
      }
    }
    if (raw.status === "EXPIRED" || raw.status === "REJECTED") {
      approvalRecordsValid = false;
      add("APPROVAL_NOT_ACCEPTABLE", `approvals[${index}].status`, "Rejected or expired approval cannot satisfy readiness.");
    }
    if (!["NOT_REQUESTED", "PENDING", "APPROVED", "REJECTED", "EXPIRED"].includes(String(raw.status))) {
      approvalRecordsValid = false;
      add("APPROVAL_STATUS_INVALID", `approvals[${index}].status`, "Approval status is invalid.");
    }
  }

  for (const role of REQUIRED_APPROVALS) {
    const approval = approvals.get(role);
    if (!approval || approval.status !== "APPROVED") {
      add("REQUIRED_APPROVAL_MISSING", `approvals.${role}`, `Required approval ${role} is not approved.`);
    }
  }

  let mandatoryGatesPass = true;
  const seenGateIds = new Set<string>();
  const suppliedGateIds = new Set<string>();
  for (const [index, raw] of input.gates.entries()) {
    const path = `gates[${index}]`;
    if (!isObject(raw)) {
      add("GATE_INVALID", path, "Gate entry must be an object.");
      mandatoryGatesPass = false;
      continue;
    }
    if (typeof raw.gateId !== "string" || raw.gateId.trim() === "") {
      add("GATE_ID_INVALID", path + ".gateId", "Gate ID is required.");
      mandatoryGatesPass = false;
      continue;
    }
    if (seenGateIds.has(raw.gateId)) {
      add("GATE_DUPLICATE", path + ".gateId", "Gate IDs must be unique.");
      mandatoryGatesPass = false;
    }
    seenGateIds.add(raw.gateId);
    suppliedGateIds.add(raw.gateId);
    if (!(REQUIRED_GATE_IDS as readonly string[]).includes(raw.gateId)) {
      add("GATE_ID_UNKNOWN", path + ".gateId", "Gate ID is not part of the approved readiness profile.");
      mandatoryGatesPass = false;
      continue;
    }
    if (raw.mandatory !== true) {
      add("MANDATORY_GATE_DOWNGRADED", path + ".mandatory", "A profile-mandatory gate cannot be downgraded.");
      mandatoryGatesPass = false;
      continue;
    }
    if (raw.status === "FAIL" || raw.status === "NOT_EVIDENCED" || raw.status === "IN_PROGRESS") {
      mandatoryGatesPass = false;
      add("MANDATORY_GATE_NOT_PASSED", `${path}.status`, "Mandatory gate is not passed.");
      continue;
    }
    if (raw.status === "NOT_APPLICABLE_APPROVED") {
      const authority = approvals.get("INSTITUTIONAL_AUTHORITY");
      if (authority?.status !== "APPROVED" || !Array.isArray(raw.evidenceRefs) || raw.evidenceRefs.length === 0) {
        mandatoryGatesPass = false;
        add("NOT_APPLICABLE_NOT_AUTHORIZED", path, "Not-applicable gate requires institutional authority approval and evidence reference.");
      }
      continue;
    }
    if (raw.status !== "PASS") {
      mandatoryGatesPass = false;
      add("GATE_STATUS_INVALID", `${path}.status`, "Mandatory gate status is invalid.");
      continue;
    }
    if (typeof raw.ownerRef !== "string" || raw.ownerRef.trim() === "" ||
        !Array.isArray(raw.evidenceRefs) || raw.evidenceRefs.length === 0 ||
        !isValidTimestamp(raw.lastVerifiedAt)) {
      mandatoryGatesPass = false;
      add("GATE_EVIDENCE_INCOMPLETE", path, "Passed gate requires owner, evidence references, and valid verification timestamp.");
    } else {
      if (new Set(raw.evidenceRefs).size !== raw.evidenceRefs.length) {
        mandatoryGatesPass = false;
        add("EVIDENCE_REFERENCE_DUPLICATE", path + ".evidenceRefs", "Evidence references must be unique within a gate.");
      }
      if (Date.parse(raw.lastVerifiedAt) > now.getTime()) {
        mandatoryGatesPass = false;
        add("GATE_VERIFICATION_FUTURE", path + ".lastVerifiedAt", "Gate verification timestamp cannot be in the future.");
      }
    }
    if (raw.evidenceExpiresAt !== null && raw.evidenceExpiresAt !== undefined) {
      if (!isValidTimestamp(raw.evidenceExpiresAt) || Date.parse(raw.evidenceExpiresAt) <= now.getTime()) {
        mandatoryGatesPass = false;
        add("EVIDENCE_EXPIRED", `${path}.evidenceExpiresAt`, "Evidence expiry is invalid or has elapsed.");
      }
    }
  }

  for (const gateId of REQUIRED_GATE_IDS) {
    if (!suppliedGateIds.has(gateId)) {
      mandatoryGatesPass = false;
      add("MANDATORY_GATE_MISSING", "gates." + gateId, "Required profile gate " + gateId + " is missing.");
    }
  }

  let criticalRiskOpen = false;
  for (const [index, raw] of input.openRisks.entries()) {
    if (!isObject(raw)) {
      add("RISK_INVALID", `openRisks[${index}]`, "Risk entry must be an object.");
      criticalRiskOpen = true;
      continue;
    }
    if (raw.status !== "CLOSED" && (raw.severity === "CRITICAL" || raw.severity === "HIGH")) {
      criticalRiskOpen = true;
      add("HIGH_RISK_OPEN", `openRisks[${index}]`, "Open high or critical risk blocks readiness.");
    }
    if (raw.status !== "CLOSED" && (typeof raw.ownerRef !== "string" || raw.ownerRef.trim() === "" ||
        !isValidDate(raw.dueDate))) {
      add("RISK_OWNER_OR_DUE_DATE_MISSING", `openRisks[${index}]`, "Open risks require an accountable owner and due date.");
    }
  }

  const requiredApprovalsPass = approvalRecordsValid && REQUIRED_APPROVALS.every(role => approvals.get(role)?.status === "APPROVED");
  const allApprovalsPass = approvalRecordsValid && ALL_APPROVALS.every(role => approvals.get(role)?.status === "APPROVED");
  let computedDecision: ReadinessDecision = "BLOCKED";
  if (mandatoryGatesPass && requiredApprovalsPass && !criticalRiskOpen) {
    const openNonCriticalRisks = input.openRisks.some(raw =>
      isObject(raw) && raw.status !== "CLOSED" && raw.severity !== "HIGH" && raw.severity !== "CRITICAL",
    );
    if (allApprovalsPass) {
      computedDecision = openNonCriticalRisks ? "CONDITIONAL" : "INSTITUTIONALLY_APPROVED";
    } else {
      computedDecision = "READY_FOR_INSTITUTIONAL_REVIEW";
    }
  }

  if (declaredDecision === "INSTITUTIONALLY_APPROVED" && !allApprovalsPass) {
    add("INSTITUTIONAL_AUTHORITY_APPROVAL_MISSING", "approvals.INSTITUTIONAL_AUTHORITY", "Institutional authority approval is required for institutionally approved status.");
  }

  if (declaredDecision !== computedDecision) {
    add("DECISION_MISMATCH", "decision", `Declared ${declaredDecision} does not match computed ${computedDecision}.`);
  }

  return {
    declaredDecision,
    computedDecision,
    consistent: declaredDecision === computedDecision && !issues.some(issue => issue.code === "DECISION_INVALID" || issue.code === "REGISTER_COLLECTIONS_INVALID"),
    issues,
  };
}
