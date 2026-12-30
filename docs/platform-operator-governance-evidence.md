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


## P65 — DBA-controlled operator provisioning and revocation

Migration `0016_platform_operator_dba_provisioning.sql` adds a single audited application path for already-approved operator changes:

- A dedicated `NOLOGIN`, `NOINHERIT`, `NOBYPASSRLS` executor role owns a narrowly scoped `SECURITY DEFINER` function. The executor cannot authenticate and is not granted to an application identity.
- `helixis_apply_approved_platform_operator_change(request_id, change_reference)` applies ENROLL, SUSPEND or REACTIVATE only after the request has reached APPROVED and two distinct approving operators are still ACTIVE.
- A transaction-scoped advisory lock serializes allowlist changes. ENROLL rejects existing identities; SUSPEND requires an ACTIVE target and preserves at least two active platform operators; REACTIVATE requires an existing SUSPENDED target.
- Allowlist mutation, immutable provisioning event insertion and transition to APPLIED occur in one database transaction. A repeated call cannot replay an already-applied request.
- The event records the database session role, dedicated executor role, approved action/target, timestamp and a constrained non-sensitive change-ticket reference. Correlate the database session role with institution-controlled database audit logs; it is not asserted to be an individual human identity.
- The migration grants no EXECUTE privilege to PUBLIC or the application runtime and does not guess or create an institutional DBA group. After institutional review, a DBA must explicitly grant function execution to the approved DBA group. No direct application grants are introduced.

**DBA enablement (not executed by this migration):** after institutional approval, grant only `EXECUTE` on `public.helixis_apply_approved_platform_operator_change(uuid,text)` to the institution's dedicated DBA group. Do not grant this function to the web/auth runtime. The executor role's table privileges are internal to the security-definer function; do not grant membership in the executor role to login roles.

The PostgreSQL integration suite exercises ENROLL, SUSPEND, REACTIVATE, replay rejection, duplicate enrollment rejection, immutable provisioning events and the absence of application-runtime privileges. All identities and targets are synthetic. Migration 0016 is CI-only until reviewed and deployed by an authorized institutional DBA. It does not enable clinical access, EHR/HIS integration, patient data, chart writes or autonomous clinical decisions.


## P66 — operator recertification and independent emergency recovery

Migration `0017_platform_operator_recertification_recovery.sql` adds two separate control paths.

### Periodic recertification
- DBA-created recertification cycles and assignments identify the operators due for review.
- Each assigned operator must submit their own attestation, an opaque evidence reference and SHA-256 digest.
- A different currently active platform operator must independently confirm or reject the attestation with a rationale. Assignment identity and submitted evidence are immutable; recertification events are append-only.
- The status view derives `OVERDUE` from the due date without silently changing operator access. Overdue is a governance signal, not automatic suspension or proof that access is no longer authorized.

### Emergency recovery
- A separate institutional recovery-custodian allowlist is provisioned and suspended out of band by the institution's DBA. It is independent of the platform-operator allowlist, so recovery can proceed when all platform operators are unavailable.
- Recovery requests are restricted to ENROLL or REACTIVATE, expire after 24 hours by default, and require a non-sensitive institutional evidence reference and SHA-256 digest. Two distinct active recovery custodians must approve; the requester cannot approve their own request.
- A dedicated `NOLOGIN` recovery executor applies only an APPROVED, unexpired request, revalidates both custodians, serializes allowlist changes with the P65 advisory lock, and records immutable provisioning evidence with database session identity and DBA change reference.
- The migration does not grant application access to recovery tables or the executor. An institution must separately designate custodians and explicitly grant function execution to its approved DBA group after review.

The PostgreSQL integration suite tests self-attestation, independent review, overdue status without automatic suspension, immutable recertification history, requester/reviewer separation, two-custodian quorum, recovery with zero active platform operators, replay rejection, immutable provisioning evidence and application-runtime privilege denial.

Evidence is metadata only; evidence bytes remain in an institution-approved external store. This is CI-only governance code, not a deployed emergency service. No automatic operator suspension, clinical access, live endpoint, patient data, EHR/HIS integration, chart write or autonomous clinical decision capability is enabled.


P66 validation: workflow run [#52702209544](https://github.com/yourgeekbro/Helixis-AI/actions/runs/52702209544) passed PostgreSQL repository integration and lint/typecheck/unit tests/production build on implementation commit `7548b19cdf59b2b26919d00b3fa051455625c3fb`. The workflow validates synthetic test fixtures only; the migration remains undeployed and institution-specific DBA provisioning is not configured.


## P68 — audited governance-alert acknowledgement

Migration `0019_platform_governance_alert_acknowledgement.sql` adds a narrow acknowledgement path for governance alerts:

- Only an identity currently present as an ACTIVE platform operator can acknowledge an alert.
- The acknowledgement records issuer, subject, timestamp and a required rationale. It does not assert that the underlying condition has been remediated.
- A row lock serializes acknowledgement attempts. Only PENDING or DELIVERY_FAILED alerts can be acknowledged; repeated attempts and later mutation are rejected.
- Each acknowledgement creates a separate append-only event with actor attribution and rationale.
- A dedicated NOLOGIN governance executor owns the SECURITY DEFINER function. PUBLIC and the web/auth runtime receive no EXECUTE grant, and no application access to the alert outbox or event table is added.
- The existing PENDING / DELIVERY_FAILED / ACKNOWLEDGED lifecycle is retained. No notification provider, dispatcher, scheduler, delivery worker or production grant is configured.

The migration and integration tests use synthetic platform identities and alert metadata only. Acknowledgement is not evidence of remediation, notification delivery or clinical safety. No clinical endpoint, patient data, EHR/HIS integration, chart writes or autonomous clinical decisions are introduced.


## P69 — governance-alert follow-up evidence

Migration `0020_platform_governance_alert_followup_evidence.sql` adds a separate append-only follow-up ledger for acknowledged governance alerts.

- Active platform operators may record investigation started, remediation reported, false positive reported or escalation metadata.
- Each record captures issuer/subject, rationale and optional opaque evidence reference plus SHA-256 digest. Reference and digest must be supplied together.
- Follow-up is permitted only after the alert has been acknowledged. The alert row is locked while the follow-up is appended.
- UPDATE and DELETE are rejected. The dedicated NOLOGIN governance executor owns the SECURITY DEFINER function; PUBLIC and application runtime receive no EXECUTE or table access.
- A follow-up is an operator report, not independent verification, proof of remediation, proof of delivery or a clinical safety determination. Evidence bytes remain outside PostgreSQL in an institution-approved store.

The PostgreSQL integration test covers successful recording, attribution, evidence metadata, immutable history, incomplete evidence rejection and inactive-operator rejection. CI passed in run 52735088749 (PostgreSQL integration and lint/typecheck/unit/build). PR #73 was merged to main at commit `e6e3328bcfd0e9e09a93e07caf163fee3ed69ef9`. The migration is not deployed and no scheduler, notification delivery, production grant, clinical endpoint or patient-data access is enabled.


## P70 — independent governance-alert remediation verification

Migration `0021_platform_governance_alert_independent_verification.sql` adds a separate append-only assessment ledger linked to P69 `REMEDIATION_REPORTED` follow-ups.

- Only a currently ACTIVE platform operator other than the remediation reporter may record an assessment.
- Results are explicit: `VERIFIED`, `NOT_VERIFIED` or `INCONCLUSIVE`. Each record captures verifier issuer/subject, rationale and optional paired opaque evidence reference/SHA-256 digest.
- The follow-up row is locked while the assessment is appended. Verification history rejects UPDATE and DELETE.
- A dedicated NOLOGIN governance executor owns the SECURITY DEFINER function. PUBLIC and application runtime receive no EXECUTE or table access.
- Verification does not close or mutate the alert and is not proof of evidence authenticity, delivery or clinical safety. Evidence bytes remain in an institution-approved external store.

The PostgreSQL integration suite checks independent reviewer acceptance, self-verification denial, immutable history and unchanged alert status. The migration is CI-only pending review and institutional DBA deployment; no scheduler, notification delivery, clinical endpoint, patient-data access, EHR/HIS integration or chart-write capability is enabled.


### P70 CI correction

The first P70 PostgreSQL run exposed a fixture identity mismatch: the test attempted verification using `owner-1`, which is not provisioned as a platform operator. The verifier fixture now uses the already-active `independent-reviewer-2`, distinct from the `independent-reviewer` remediation reporter. The database's active-operator and non-self-verification controls remain unchanged. Fresh CI is required before P70 is complete.


## P71 — controlled governance-alert resolution

Migration `0022_platform_governance_alert_controlled_resolution.sql` adds a separate append-only resolution ledger.

- Resolution is allowed only against the latest P70 assessment for the remediation follow-up, and that assessment must be `VERIFIED`. Later `NOT_VERIFIED` or `INCONCLUSIVE` assessments make an earlier VERIFIED record stale for resolution.
- A currently ACTIVE resolver must be different from both the remediation reporter and the independent verifier.
- Each alert may have only one resolution record. The record captures its alert, follow-up and verification links, resolver issuer/subject, rationale, timestamp and optional paired opaque evidence reference/SHA-256 digest.
- Resolution locks the P69 follow-up while checking the latest P70 assessment, serializing against concurrent verification writes. A trigger rejects any new assessment after resolution.
- The original alert remains `ACKNOWLEDGED`; resolution is not an update to the alert row. Resolution history rejects UPDATE and DELETE.
- A dedicated NOLOGIN governance executor owns the SECURITY DEFINER function. PUBLIC and application runtime receive no function execution or table access.
- All test identities and evidence references are synthetic. The record is an institutional governance disposition, not proof of evidence authenticity, remediation quality or clinical safety.

Migration 0022 is CI-only pending review and institutional DBA deployment. No scheduler, notification delivery, clinical endpoint, patient-data access, EHR/HIS integration or chart-write capability is enabled.
