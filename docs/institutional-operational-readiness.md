# Institutional operational-readiness contract

## Purpose and decision boundary

This document defines the evidence an institution must approve before Helixis operational telemetry or a clinical read route can be treated as operationally ready. It is an acceptance contract, not an assertion that any service objective, control, vendor, or deployment currently exists.

All numeric values below are **proposed starting points for institutional review**, not defaults, guarantees, or approved service-level objectives. The institution's named service owner, security/privacy owners, clinical governance, and infrastructure team must set or explicitly accept each target, measurement window, exclusions, and evidence source. An unset or unapproved value is a failed gate.

Operational telemetry remains diagnostic. It cannot replace durable clinical audit, pre-membership security audit, authorization, or clinical safety controls. Telemetry loss must never weaken those controls.

## Required operational profile

Before an implementation can be accepted, record an approved value and evidence for every row.

| Area | Measurable acceptance criterion | Proposed review starting point | Required evidence |
|---|---|---|---|
| Service availability | Monthly successful telemetry-ingest availability, measured at the approved enqueue boundary; report numerator, denominator, exclusions, and measurement source | 99.9% monthly | Synthetic probe results, SLI query, maintenance policy, owner approval |
| Queue saturation | Queue occupancy warning and critical thresholds, each with a sustained duration; queue capacity and high-water mark are explicit | Warn at 70% for 5 min; critical at 85% for 1 min | Load test at forecast peak and burst, occupancy/drop metrics, bounded-memory evidence |
| Event loss | Count and rate of dropped events; distinguish queue overflow, shutdown loss, serialization rejection, and exporter rejection | Zero expected drops under agreed normal peak; alert on any sustained drop rate | Injected-overflow tests, loss accounting, alert exercise |
| Exporter recovery | Time from dependency recovery to successful export resumption; bounded retry policy and maximum retry age are defined | Resume within 5 min after dependency recovery | Fault-injection, reconnect/restart tests, retry traces without sensitive identifiers |
| Backlog drain | Time to drain a known backlog after recovery without violating request-path latency or memory bounds | Drain forecast peak backlog within 15 min | Recovery load test and queue-age/high-water measurements |
| Retention | Approved retention period by event class, deletion schedule, backup expiry, legal hold, and proof of deletion | Institution to choose; review 30–90 days as a starting range only | Data inventory, retention configuration, deletion/backup-expiry test, policy approval |
| Access control | Named roles, least privilege, MFA for privileged access, break-glass process, periodic review, and access logging | Quarterly access review proposed | Role matrix, configuration export, access review record, access test |
| Transport and storage | Encryption in transit and at rest, key ownership/rotation, secret handling, and destination allow-list | Institution security standard | TLS/config evidence, key-management review, secret scan, egress test |
| Audit dependencies | Clinical audit and pre-membership security audit acknowledgement semantics, outage behavior, alerting, and escalation are explicitly tested | No bypass or downgrade permitted | Durable sink conformance, failure-injection, reconciliation evidence, owner sign-off |
| Monitoring and response | Alert thresholds, on-call ownership, severity mapping, escalation, incident runbooks, and test cadence | 24/7 response only if institution requires it | Alert exercise, on-call rota, incident tabletop, runbook approval |
| Change and resilience | Capacity review, schema/version compatibility, rollback, backup/restore where applicable, and disaster-recovery objectives | Institution to approve RTO/RPO | Restore/recovery exercise, version compatibility tests, change records |

The institution must replace each proposed starting point with an approved value or record a reasoned alternative. A blank value is not an approval.

## Mandatory invariants

1. **Bounded request path:** telemetry admission is local, synchronous, bounded, and non-blocking. No request waits for network export.
2. **No clinical identifiers:** telemetry events and metric labels must not contain patient, tenant, subject, actor, request, trace, proof, claim, assertion, source, URL, query, cursor, token, or exception content. Use only approved fixed low-cardinality dimensions.
3. **No audit substitution:** telemetry `ACCEPTED` is queue admission only. It is never durable delivery acknowledgement.
4. **Audit dependency preserved:** if a required clinical or pre-membership audit write fails, the existing fail-closed behavior remains. Telemetry availability cannot authorize a request or bypass an audit dependency.
5. **No hidden loss:** drops, exporter failures, queue saturation, and shutdown losses must be measurable without logging sensitive payloads.
6. **Least privilege:** exporter identities can write only to the approved destination; dashboard/read roles are separately scoped; administrative access is attributable and reviewed.
7. **Retention enforced:** retention applies to primary stores, replicas, backups, exports, and diagnostic copies. Legal holds and deletion exceptions are explicit.
8. **No unapproved production route:** route registration and clinical endpoint exposure remain blocked until identity, tenant membership, subject access, durable audit, protected telemetry, deployment, institutional authorization, and clinical governance gates are approved and evidenced.

## Acceptance evidence package

A production adapter proposal must provide all of the following, tied to a versioned deployment/configuration:

- Signed operational profile naming the service owner, approvers, review date, environment, and approved numeric SLO/threshold values.
- Load, burst, saturation, memory-bound, concurrent-producer, exporter-stall, restart, shutdown, and recovery test results.
- Dashboards/SLIs and alert rules demonstrating queue occupancy, high-water mark, dropped events, exporter health, backlog age, and recovery time using only approved low-cardinality labels.
- Access-control matrix and evidence for privileged access, periodic review, key rotation, transport protection, and destination restrictions.
- Retention/deletion configuration and test evidence covering backups and downstream copies.
- Clinical-audit and pre-membership-audit dependency maps, outage tests, durable acknowledgement semantics, and proof that telemetry failure cannot alter audit or authorization outcomes.
- Incident runbooks, escalation ownership, alert exercises, rollback plan, and change-management record.
- Institutional security/privacy approval and clinical governance authorization where required.

## Readiness decision

Use only these decision states:

- **BLOCKED:** any mandatory invariant fails; an approval/evidence item is missing; audit dependencies are unproven; or the service has not passed the required tests.
- **CONDITIONAL:** all mandatory invariants pass, but one or more institution-approved non-critical operational actions remain open with owner and due date. This state does not authorize clinical endpoint exposure.
- **READY FOR INSTITUTIONAL REVIEW:** the evidence package is complete and internally verified. This is not institutional approval and does not authorize live clinical use.
- **INSTITUTIONALLY APPROVED:** named institutional approvers have signed the versioned profile and deployment evidence. This status must be recorded outside this codebase's self-assessment and is subject to the institution's change process.

No code-level checklist or CI result can set the final institutional approval state. CI validates repository contracts and tests only.

## Current Helixis status

- The telemetry event schema and bounded sink conformance harness are contract/test artifacts.
- There is no production queue, exporter, metrics backend, dashboard, alerting integration, retention service, or institutional access-control deployment in this repository.
- No institutional SLOs, retention periods, operational owner, vendor, or approvals have been supplied.
- Durable clinical audit and pre-membership audit have repository contracts and PostgreSQL foundations, but institution-specific deployment, identity, operational ownership, and end-to-end production evidence remain outstanding.
- Therefore the current operational-readiness decision is **BLOCKED**.
- No live patient data, EHR/HIS integration, chart writes, autonomous clinical decisions, or clinical HTTP endpoint are introduced by this milestone.

## Review cadence

The institution should re-approve the profile at least annually and after material changes to data classification, exporter/destination, identity/access model, retention, audit dependencies, traffic envelope, or incident posture. Re-run relevant conformance, load, recovery, and access tests after changes. Preserve prior approved versions and evidence according to institutional records policy.
