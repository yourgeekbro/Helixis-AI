# Institutional deployment acceptance and evidence register

## Purpose

P28 adds a versioned, machine-readable register to track evidence, owners, due dates, approval states, and risks required by the P27 operational-readiness contract.

Files:
- `docs/institutional-readiness-register.schema.json`: strict JSON Schema for the register structure.
- `docs/institutional-readiness-register.template.json`: deliberately incomplete template whose decision is `BLOCKED`.
- `tests/institutional-readiness-register.test.cjs`: structural regression checks for the checked-in template.

## How to use

1. Copy the template into the institution's controlled governance/evidence system. Do not treat this repository template as the authoritative record for confidential approvals or evidence.
2. Assign a stable register ID and profile version. Record the target environment and review timestamp only when an actual review occurs.
3. For every gate, assign an accountable owner, due date, verification timestamp, and evidence references. Evidence references should point to controlled records; do not embed clinical records, patient data, credentials, tokens, or confidential raw audit payloads.
4. Keep each approval separate by role. An approval must identify the authorized approver reference, timestamp, and scope. Do not self-assert institutional approval in code.
5. Record risks with severity, owner, due date, and lifecycle status. A risk marked accepted requires an explicit authorized decision outside this template.
6. Reconcile the decision against P27. Any missing mandatory gate, failed control, missing approval, or unverified evidence keeps the decision `BLOCKED`.
7. Preserve historical versions and review changes under the institution's records/change-management policy.

## Gate semantics

- `NOT_EVIDENCED`: no acceptable evidence has been supplied or reviewed. This is the template default.
- `IN_PROGRESS`: evidence gathering or remediation is underway; it is not a pass.
- `PASS`: the named reviewer verified evidence against the approved profile and recorded a verification timestamp.
- `FAIL`: the requirement failed; decision remains blocked.
- `NOT_APPLICABLE_APPROVED`: only valid with explicit institutional approval and rationale in controlled records. Never use it as a shortcut for missing evidence.

Approval statuses are independent of technical gate statuses. A technical gate passing does not imply institutional approval.

## Decision rules

- `BLOCKED`: any mandatory gate is not PASS, any required approval is not APPROVED, a critical risk remains open, or evidence is missing/expired.
- `CONDITIONAL`: only after all mandatory gates and required approvals pass; remaining non-critical conditions have named owners and due dates. This state does not authorize live clinical endpoint exposure.
- `READY_FOR_INSTITUTIONAL_REVIEW`: evidence is internally complete and independently checked, awaiting formal institutional decision. It does not authorize live clinical use.
- `INSTITUTIONALLY_APPROVED`: only when the institution's authorized governance process has approved the exact profile/deployment version. This repository cannot confer this status.

The JSON Schema validates shape and enumerated values, not truth, authorization, evidence freshness, signatures, or decision consistency. An institution must implement semantic validation and access controls in its controlled system before relying on the register.

## Privacy and security

Store references to controlled evidence, not evidence payloads. Do not include patient/subject identifiers, clinical content, tokens, secrets, raw request/query/cursor data, or exception text. Approval references must be opaque and non-sensitive. Access to the register and linked evidence must follow institutional least-privilege and retention policies.

## Current state

The checked-in template is intentionally `BLOCKED`: all gates are `NOT_EVIDENCED`, owners and evidence references are empty, and approvals are `NOT_REQUESTED`. It is a template, not a statement that any institution has reviewed or approved Helixis.

No production integration, route, live patient data, EHR/HIS connection, chart write, or autonomous clinical decision is introduced. Clinical endpoint exposure remains blocked pending institutional authorization and infrastructure.
