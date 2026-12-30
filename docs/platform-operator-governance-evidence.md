# P62 — Platform Operator Governance and Institutional Verification Evidence

## Institutional evidence records

Migration `0014_platform_operator_governance_evidence.sql` adds metadata-only evidence records for institutional onboarding. Supported categories include legal registration, healthcare licensing, authorized representatives, security attestations, data-processing agreements and institutional authorization.

Each record captures the submitting OIDC issuer/subject, issuing organization, opaque evidence reference, SHA-256 digest, submission time and optional expiry. Review decisions require a distinct reviewer identity, timestamp and rationale. The schema rejects a submitter reviewing their own evidence and validates digest format. Evidence lifecycle events are append-only.

**No document bytes are stored in PostgreSQL.** The reference must point to a separately approved institutional document store. Do not place patient records, patient identifiers, clinical documents, credentials or secrets in these fields. P62 does not implement file upload, URL fetching, evidence review APIs or a production document store.

## Platform operator governance

The migration adds operator-change request and approval records for future controlled enrollment, suspension and reactivation. A requester cannot approve their own request; each approval must be made by an active operator; reviewer identities are unique per request. The approval table supports a two-distinct-reviewer threshold before a request could be considered for application.

This is a governance data foundation, not an active operator-management workflow. It adds **no application grants** and no endpoint that mutates `helixis_platform_operators`. Initial bootstrap and actual allowlist changes remain DBA-controlled. A later milestone must implement request lifecycle APIs, threshold evaluation, replay-safe application, reviewer separation, and operational alerting before this mechanism can be used.

## Security and validation boundaries

- Platform evidence and operator governance tables are global control-plane metadata, not tenant clinical data.
- All tables are denied to PUBLIC; this migration adds no runtime privileges.
- Evidence review cannot be self-approved; operator requests cannot be self-approved.
- Operator approval records require active platform operator identities.
- Evidence event history rejects UPDATE and DELETE.
- The schema does not prove the authenticity of an uploaded document or its issuer. Human/institutional verification remains required.
- The schema does not provide cryptographic anchoring, retention automation, malware scanning, legal verification, or storage encryption. Those require approved infrastructure and controls.

Migration 0014 is CI-tested only and is not deployed. No live patient data, EHR/HIS integration, clinical API, chart write, medical advice or autonomous clinical decision capability is enabled.


## P64 — controlled operator workflow invariants

Migration `0015_platform_operator_workflow_controls.sql` hardens the P62 governance foundation:

- Operator change requests expire after seven days by default; expired requests cannot receive approvals.
- Request details and reviewer decisions are immutable. Valid transitions are PENDING to APPROVED, REJECTED, CANCELLED or EXPIRED; APPROVED may transition to APPLIED only.
- APPROVED requires two distinct active operator approvals; REJECTED requires a recorded rejection.
- Approval insertion locks the request row, serializing concurrent reviewer decisions and preventing approvals after resolution or expiry.
- Request creation and each reviewer decision automatically create append-only events with actor identity and rationale.
- APPLIED records an externally completed operation; it does not mutate the operator allowlist.

The workflow remains a database-enforced governance foundation. It adds no application grants or authenticated platform APIs. Institutional approval, a privileged global database role, operational alerting and DBA-run provisioning remain prerequisites before live use.

P64 implementation note: request-submission audit events are written by a dedicated AFTER INSERT trigger, separate from the request lifecycle UPDATE/DELETE guard. This ensures the referenced request row exists before its immutable REQUESTED event is inserted.
