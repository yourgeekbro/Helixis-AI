# P36 — Institutional infrastructure integration plan

## Status and decision boundary

**Status: planning baseline only; all institution-specific selections remain open.**

P36 converts the existing identity, tenant authorization, governance signing, PostgreSQL persistence, audit, and operational-readiness contracts into an institution-facing integration plan. It does not select a hosting provider, identity provider, database service, key-management vendor, region, or retention policy. Those decisions require the participating institution's architecture, security, privacy, clinical-governance, infrastructure, and procurement owners.

The current product remains a synthetic-data demonstration. No live clinical endpoint or production clinical data path is authorized by this plan.

## 1. Existing implementation baseline

The repository already contains framework-neutral contracts and test-backed foundations for:

- Verified identity, tenant membership, capabilities, and subject access (P9–P11).
- OIDC integration seams and transaction-store conformance.
- Tenant-scoped, append-only PostgreSQL evidence, claim-proof, review, governance-register, approval-event, and audit persistence.
- Signed governance approval/evidence payload verification (P31).
- Versioned immutable governance register storage (P32).
- Approval expiry, revocation, and supersession lifecycle (P33).
- Hash-chained governance audit ledger and signed checkpoints (P34).
- Institutional governance review orchestration (P35).
- Operational telemetry and institutional readiness evidence contracts.

These are implementation contracts and CI-tested repository behavior. They are not proof of an institution's identity configuration, production database, deployment, audit archive, operational procedures, legal compliance, or clinical safety.

## 2. Target architecture (logical, provider-neutral)

```mermaid
flowchart TB
  U[Institution-managed clinician identity] --> IDP[Institution-approved OIDC provider]
  B[Browser] --> APP[Helixis server application]
  IDP --> APP
  APP --> AUTH[Verified identity adapter]
  AUTH --> MEM[Authoritative membership and capability resolver]
  MEM --> SVC[Server-side domain services]
  SVC --> DB[(Tenant-scoped PostgreSQL)]
  SVC --> KMS[Institution-controlled signing key registry / KMS]
  SVC --> AUD[(Append-only audit store)]
  AUD --> EXT[Independent checkpoint / archive domain]
  APP --> TEL[Privacy-minimized operational telemetry]
  TEL --> OBS[Institution-approved monitoring / SIEM]
```

The diagram is a target logical boundary, not a deployed topology. Every arrow requires an approved network path, service identity, data classification, access policy, and operational owner.

### Request path

1. Browser sends an authenticated request to the server application over the institution-approved ingress.
2. Server validates the identity-provider response/session through the selected OIDC adapter. Browser-supplied identity, tenant, role, or capability values are never authoritative.
3. Server resolves active tenant membership and the requested subject/resource authorization from institution-owned authoritative systems.
4. Domain service obtains a tenant-scoped database transaction and sets tenant context transaction-locally on the same pinned connection.
5. The service performs only the capability allowed by the route and current release gate. Clinical access, if separately approved later, remains read-only by default.
6. Required durable audit writes complete before success is returned. Failure to persist required audit must preserve fail-closed behavior.
7. Operational telemetry is bounded, privacy-minimized, and non-blocking; it cannot authorize a request or substitute for durable audit.

## 3. Environment strategy

Use separate, institution-controlled environments with separate credentials, issuer/client registrations, database instances or strongly isolated databases, signing keys, audit destinations, and telemetry destinations.

| Environment | Permitted data | Purpose | Gate |
|---|---|---|---|
| Local development | Synthetic fixtures only | Domain and UI development | No institutional credentials or live data |
| Shared development | Synthetic fixtures only | Integration and developer testing | Isolated non-production identity and database |
| Institutional test / staging | Synthetic or institution-approved test data only | OIDC, membership, key, database, audit, load and recovery tests | Written institution approval and data-processing controls |
| Production | Only data and workflows explicitly authorized by the institution | Approved operational service | All release gates in section 11 signed and evidenced |

Do not copy production data into lower environments. Any exception for de-identified or synthetic test data requires institution-defined approval, provenance, and re-identification risk assessment.

## 4. Identity, membership, and authorization integration

The provider decision remains blocked pending institutional input. Do not hard-code Entra ID, Okta, Keycloak, or any other provider.

Required integration decisions and evidence:

- OIDC issuer, audience/client registration, supported asymmetric algorithms, metadata/JWKS trust, key rotation, logout and revocation semantics.
- Authorization Code + PKCE, state/nonce validation, one-time transaction state, callback allow-list, secure server-side session, cookie and CSRF policy.
- MFA/authentication-context requirements and maximum authentication age for each capability.
- Authoritative source for clinician identity, affiliation, tenant membership, role assignment, suspension and deprovisioning.
- Role-to-capability mapping approved by the institution, with least privilege and deny-by-default behavior.
- Membership freshness/revocation SLA and cache invalidation behavior.
- Break-glass policy, if any, designed and approved separately; no implicit fallback when the identity or membership service is unavailable.

**Acceptance:** negative tests prove issuer/audience mismatch, expired/revoked identity, inactive membership, tenant mismatch, capability denial, subject-access denial, and directory outage all fail closed.

## 5. Governance trust and signing-key integration

P31 verifies Ed25519 signatures against an injected trust-key snapshot. P31 does not establish the authenticity of that snapshot.

The institution must own:

- Trust-root provisioning and approval.
- Key generation and custody in an approved HSM/KMS or equivalent protected system.
- Key ID uniqueness, signer identity binding, role/purpose scopes, validity windows, rotation, revocation and emergency disablement.
- Public-key distribution integrity and authenticated versioning of trust snapshots.
- Signing authorization, MFA/step-up controls, signing ceremony and signer lifecycle.
- Backup and recovery of trust metadata without exporting private signing material.
- Independent verification of audit checkpoints in a separate trust domain.

Private signing keys must never be committed to Git, included in application images, sent to the browser, or written to logs. The application should receive only the minimum signing or verification capability needed for a specific operation. If signing occurs externally, the service must verify returned signatures against the institution-controlled public-key snapshot and bind them to the exact register version, digest, role, purpose, and scope.

**Acceptance:** key rotation, revocation, wrong-role, wrong-purpose, stale trust snapshot, unknown key, signature tampering, and recovery scenarios are exercised with synthetic test keys in a non-production environment.

## 6. Database and migration operations

The PostgreSQL schema uses tenant-scoped RLS and append-only controls in multiple domains. Production deployment must preserve the tested security model.

Required controls:

- Institution-approved managed PostgreSQL version, region, network boundary, encryption and backup configuration.
- Separate migration owner and application runtime roles. Runtime roles must not own protected tables, must not be superusers, must have NOBYPASSRLS, and must have only explicitly required grants.
- Transaction-local tenant context set on the same pinned connection as all tenant-scoped statements.
- No tenant context stored as session-level pooled connection state.
- Migration execution through a controlled, reviewed, observable pipeline; application startup must not run privileged migrations.
- Backup, point-in-time recovery, restore tests, retention and deletion rules, and a documented RPO/RTO approved by the institution.
- Schema migration compatibility policy and tested rollback/forward-fix procedures. Append-only data should not be destructively rolled back.
- Database audit of privileged operations, monitoring of RLS/grant drift, capacity and connection-pool limits.

**Acceptance:** production-like integration tests use the actual proposed runtime role and prove cross-tenant denial, append-only enforcement, transaction isolation, concurrent idempotency, migration compatibility, backup restoration and privilege boundaries.

## 7. Audit, checkpoint, and retention architecture

P34's hash chain detects local event alteration/reordering relative to a trusted checkpoint. A party able to rewrite the entire ledger may recompute a chain if no independently protected checkpoint exists.

Required design:

- Persist the operational audit ledger in a tenant-scoped append-only store.
- Export signed checkpoints to a separately administered trust domain or institution-approved WORM/immutable archive.
- Define checkpoint frequency, acknowledgement, retry, outage queue, reconciliation, and alerting.
- Keep checkpoint signer custody and archive administration separate from the application database administration.
- Define independent verifier execution, evidence output, alert severity, and incident response for any chain gap or mismatch.
- Establish retention, legal hold, access, export, deletion, backup expiry and audit review requirements per event class.
- Maintain a separate pre-membership security audit channel; never fabricate a tenant context from an untrusted request selector.
- Never put clinical content, patient identifiers, subject refs, tokens, query strings, cursor tokens, or raw exception details into operational telemetry or metadata-only audit events.

**Acceptance:** fault injection demonstrates that audit persistence failure blocks protected success; independent checkpoint verification detects tampering; restore and retention tests demonstrate recoverability and policy enforcement.

## 8. Application hosting, ingress, and network

No hosting platform is selected by P36. Vercel has previously returned an account/team build-rate-limit failure for deployment checks; this is an external platform/account constraint, not a GitHub Actions failure. No successful Vercel deployment is claimed.

Before choosing hosting, institutional owners must decide:

- Approved hosting provider and data-processing/subprocessor terms.
- Hosting region, data residency, private connectivity, ingress/WAF, DNS, TLS certificate ownership and renewal.
- Whether the institution requires private networking/VPN, IP allow-listing, private service endpoints, or an institution-managed cluster.
- Runtime isolation, container/image provenance, software supply-chain controls, vulnerability scanning, patch cadence and rollback.
- Network egress allow-list for OIDC, membership, database, KMS, audit archive, telemetry and approved support services.
- Session affinity or stateless session strategy, request timeouts, body limits, rate limits, health checks and graceful shutdown.
- Separate non-production and production projects/accounts and least-privilege CI/CD deployment identities.

Do not move clinical or confidential governance data to a hosting service until institutional security, privacy, legal/procurement and data-residency review has approved the provider and configuration.

## 9. Secrets, observability, and incident response

- Use institution-approved secret management with workload identity where available; avoid long-lived static secrets.
- Separate secrets and identities per environment and service; rotate after personnel changes or suspected compromise.
- Never store secrets in GitHub repository files, workflow logs, build artifacts, client bundles, or browser storage.
- Use fixed, low-cardinality telemetry fields. Exclude patient, tenant, subject, actor, request, proof, claim, evidence, source, URL, query, cursor, token, and exception content.
- Protect logs, metrics, traces, dashboards and alert destinations with least privilege and approved retention.
- Define named on-call owner, severity matrix, incident commander, security/privacy escalation, clinical governance escalation, notification obligations, evidence preservation and post-incident review.
- Define runbooks for IdP outage, membership outage, database outage, KMS/key revocation, audit sink outage, checkpoint mismatch, telemetry loss, suspected credential compromise and data exposure.

## 10. Delivery sequence after P36

| Proposed milestone | Scope | Exit evidence |
|---|---|---|
| P37 — Institution discovery and ADR closure | Confirm pilot institution, identity provider, membership authority, hosting constraints, data classification and accountable owners | Signed decisions; no credentials or secrets in repository |
| P38 — Non-production identity integration | Implement selected OIDC adapter and membership resolver against institution test tenant | Threat-model review, conformance suite, negative authorization tests |
| P39 — Trust-key service integration | Connect institution-controlled public-key registry and signing workflow | Rotation/revocation tests, signer authorization evidence, key custody review |
| P40 — Database operations integration | Runtime pool, migration runner, managed PostgreSQL, backups and recovery | Actual runtime-role tests, restore evidence, operational runbooks |
| P41 — Audit archive and observability integration | Independent checkpoint export, protected archive, privacy-minimized telemetry and alerts | Tamper/failure injection, retention evidence, incident exercises |
| P42 — Staging deployment hardening | Approved ingress, network, secret, supply-chain and release pipeline | Penetration/security review, load/recovery results, institutional staging approval |
| P43 — Controlled read-only pilot gate review | Assess all evidence and authorize or reject a narrowly scoped pilot | Signed institutional decision; route remains disabled if any mandatory gate fails |

Milestone numbers are proposed sequencing labels, not commitments to expose a clinical route.

## 11. Release gates — all mandatory

A live clinical route remains disabled unless every applicable gate has an accountable owner, current evidence, and formal approval:

1. Institutional sponsor and service owner identified.
2. Identity provider and authoritative membership source selected and approved.
3. Cryptographic identity/session validation and MFA/assurance policy implemented.
4. Subject-access authorization implemented and independently tested.
5. Trust-key registry, custody, rotation and revocation operational.
6. Managed database, migration process, restricted runtime role and tenant isolation validated.
7. Durable audit store, independent checkpoints, retention and incident response operational.
8. Privacy-minimized telemetry, alerting and on-call coverage operational.
9. Hosting, region, network, data-processing and supply-chain review approved.
10. Backup, restore, disaster recovery, capacity and availability objectives tested.
11. Clinical governance, privacy, security, legal/regulatory and institutional approvals recorded.
12. Synthetic-data staging acceptance and security testing completed.
13. Read-only scope, permitted data, clinician review requirements and rollback/disablement plan explicitly approved.

No single green CI run, valid signature, governance register decision, or deployment check substitutes for these institutional approvals.

## 12. P36 open decision register

| Decision | Required owner | Current state | Blocks |
|---|---|---|---|
| Pilot institution and sponsor | Product / institution | NOT PROVIDED | All institutional integration |
| Identity provider and issuer | Institutional IAM | NOT SELECTED | P38 |
| Membership authority and tenant model | Institutional IAM / clinical operations | NOT SELECTED | P38 |
| MFA and session assurance | Institutional security | NOT APPROVED | P38 |
| Hosting provider and region | Infrastructure / privacy / procurement | NOT SELECTED | P42 |
| Database service and region | Infrastructure / DBA | NOT SELECTED | P40 |
| KMS/HSM and key custody | Security / IAM | NOT SELECTED | P39 |
| Audit archive / WORM and checkpoint custody | Security / records management | NOT SELECTED | P41 |
| Retention, deletion, legal hold | Privacy / legal / records | NOT APPROVED | P41 |
| SLO, RTO and RPO | Service owner / infrastructure | NOT APPROVED | P40–P42 |
| Incident response and on-call | Security operations / service owner | NOT ASSIGNED | P41–P42 |
| Clinical scope and pilot approval | Clinical governance | NOT APPROVED | P43 |
| Vercel account/team build-rate limit | Repository / deployment owner | EXTERNAL BLOCKER | Deployment check only |

Do not infer an owner, approval, provider, environment or due date. Update this table only from institution-confirmed decisions.

## 13. P36 non-goals

- No production hosting or provider selection.
- No institution-specific OIDC adapter or real account connection.
- No trust-key vendor or production signing key.
- No production database credentials, runtime pool, or migration deployment.
- No audit archive, SIEM, WORM destination, or production telemetry exporter.
- No clinical API route, patient data, EHR/HIS connection, chart write, or autonomous clinical decision.
- No claim of HIPAA, GDPR, local regulatory, or institutional compliance.

## Acceptance

P36 is complete when the provider-neutral architecture, integration sequence, mandatory release gates and open decision register are documented and linked from the engineering log. Infrastructure implementation starts only after the relevant institution supplies decisions, owners, approved test environments and authorization.
