# Readiness register semantic validation

P29 adds a deterministic semantic validator for the P28 register template. It computes a decision from gate, approval, evidence-expiry, and risk state rather than trusting the declared `decision` field.

## Rules

- Mandatory gates must be `PASS`, or `NOT_APPLICABLE_APPROVED` with institutional-authority approval and an evidence reference.
- A passed gate requires an accountable owner, at least one controlled evidence reference, and a valid verification timestamp.
- If supplied, `evidenceExpiresAt` must be a valid future timestamp. Expired or malformed evidence expiry blocks readiness.
- Required internal approvals are SERVICE_OWNER, SECURITY, PRIVACY, CLINICAL_GOVERNANCE, and INFRASTRUCTURE. Missing, pending, rejected, expired, or malformed approvals block readiness.
- `INSTITUTIONALLY_APPROVED` additionally requires INSTITUTIONAL_AUTHORITY approval.
- Open HIGH or CRITICAL risks block readiness. Open LOW or MEDIUM risks require an owner and due date and yield `CONDITIONAL`.
- Declared and computed decisions must match for `consistent` to be true.

## Decision computation

- `BLOCKED`: a mandatory gate or required approval is incomplete, evidence is expired, a high/critical risk is open, or input is malformed.
- `READY_FOR_INSTITUTIONAL_REVIEW`: mandatory gates and internal approvals pass, no high/critical risks remain, and institutional authority approval is still outstanding.
- `CONDITIONAL`: all approvals including institutional authority and mandatory gates pass, but one or more owned low/medium risks remain open.
- `INSTITUTIONALLY_APPROVED`: all mandatory gates pass, all six approval roles are approved, and no open risks remain.

## Important limits

The validator checks structure and consistency only. It cannot authenticate evidence references, verify digital signatures, prove that an approver is authorized, establish that a referenced artifact is genuine, or replace institutional governance. The caller must obtain the register from an access-controlled source and supply a trusted current time. A passing result is not permission to expose a clinical endpoint; institutional deployment and clinical governance gates remain separately required.

No patient/clinical content is accepted as evidence payload by this validator. Store opaque references only. This is not connected to production routing or any live clinical service.
