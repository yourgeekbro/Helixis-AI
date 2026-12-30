# Helixis Integration Platform — architecture decision and domain boundaries

**Milestone:** P38 — Integration platform architecture  
**Decision status:** Proposed architecture; provider and institution decisions remain open  
**Date:** 2026-12-29  
**Data boundary:** Synthetic data and sandbox-only demonstrations until institutional authorization and infrastructure gates are met.

## 1. Product architecture

Helixis is an **integration platform**, not a bespoke integration service. Hospitals, EHR/HIS vendors and third-party developers should be able to configure, build, validate and operate reusable connections themselves through documented contracts, APIs, SDKs, an integration app and (where required) a hospital-managed on-premises connector.

The platform has four logical layers:

1. **External systems and integration publishers** — hospital EHR/HIS, clinical applications, vendors and third-party connector developers. Hospitals own their source systems, network boundaries and data-access decisions.
2. **Helixis Integration Platform** — developer portal, integration registry, publisher identity, connector lifecycle, connection authorization, credential references, conformance validation, sandbox, sync orchestration and health monitoring.
3. **Clinical Data & Evidence Platform** — tenant/facility/subject identity mapping, source receipts, immutable import events, normalized assertions, provenance, source versioning and coverage.
4. **Helixis Clinical Intelligence** — patient context, discrepancy detection, evidence-grounded summaries and encounter preparation, consuming only authorized and validated evidence.

The integration platform is a reusable product surface. Clinical Intelligence is a separate consumer of the evidence platform. Neither should require a Helixis engineer to hand-build every hospital connector.

## 2. Trust boundaries: three independent decisions

A successful network connection or authenticated API call is not clinical validation.

- **Connection authorization:** Is this publisher/connection allowed to communicate with Helixis for this tenant, facility, environment and declared scope?
- **Ingestion validation:** Is the received envelope/resource structurally valid, within the registered connector contract, replay-safe, correctly versioned and attributable to a source?
- **Clinical evidence validation:** Can the platform establish subject identity, resource semantics, temporal context, provenance, completeness and conflict state sufficiently for the intended downstream use?

Passing one boundary never implies passing the next. Data that fails identity or semantic validation is quarantined or rejected with an inspectable reason; it is not silently promoted to trusted clinical evidence.

## 3. Integration methods and protocol posture

The platform is standards-based but not FHIR-only.

| Method | Platform contract |
|---|---|
| FHIR R4 and explicitly supported later versions | Versioned resource adapters and declared capability profiles |
| SMART on FHIR / OAuth 2.0 | Delegated authorization and app launch where the institution's EHR supports it |
| REST APIs and webhooks | Versioned request/response contracts, signed delivery, replay protection and delivery receipts |
| HL7 v2 | Explicit message profiles, transport boundaries, acknowledgement and source-message provenance |
| On-premises connector | Hospital-deployed agent with outbound-initiated mutually authenticated communication; no public inbound route to the hospital database |
| Helixis SDK | Typed client libraries and helpers for partner applications; SDK is not an authorization bypass |

Each adapter declares supported versions, resources/message types, operations, scopes, data direction, pagination/streaming behavior, rate limits, event semantics, retry behavior and known limitations. Unsupported versions and capabilities fail explicitly; no silent fallback or unbounded "FHIR compatible" claim.

## 4. Two-plane architecture

### Control plane

Owns organization and facility workspaces, developer/publisher profiles, integration registrations, connector metadata, version/certification status, connection metadata, requested scopes, approval state, secret references, health summaries and sync-job control metadata.

Firestore is a candidate control-plane store only. It is not selected by this ADR. Any selection requires a separate institutional decision covering hosting/region, IAM, tenant isolation, backup/restore, auditability, operational ownership, availability and regulatory obligations.

### Data and evidence plane

Owns accepted source receipts, immutable import events, identity-resolution outcomes, normalized clinical assertions, provenance, coverage, claim proofs and append-only clinical/governance audit records. Preserve the existing PostgreSQL-backed evidence, proof, tenant-isolation and audit foundation; do not replace it wholesale with Firestore.

### Secret and execution plane

OAuth client secrets, private keys, certificates and database credentials must not be stored in Firestore or ordinary integration documents. Store secret material in an approved Secret Manager/KMS/HSM or institution-controlled equivalent. Persist opaque secret references, version identifiers and rotation/revocation metadata only.

Durable workers execute imports and webhook delivery. They must use least-privilege identities, bounded queues, idempotency keys, retry/backoff and dead-letter/quarantine handling. The specific worker, queue, hosting and key-management products remain unselected.

## 5. Self-service lifecycle

1. **Register:** an authorized organization administrator creates an integration record and associates allowed facilities, environment, connector publisher/version and intended data direction.
2. **Authorize:** the institution configures OAuth, certificates, endpoint details or an on-premises connector. The platform validates redirect/issuer/audience, scopes, endpoint policy and credential references. No credential is exposed to browser code.
3. **Validate in sandbox:** run connectivity, authentication, tenant/facility isolation, schema/profile, identity mapping, provenance, temporal, coverage, idempotency, replay and conflict tests using synthetic/test records.
4. **Approve:** a hospital administrator explicitly authorizes the production connection, facilities and scopes. Helixis independently checks that the integration version is certified and all required platform gates pass. Publisher certification does not authorize hospital data.
5. **Synchronize:** durable jobs import versioned source envelopes with idempotency, receipts, checkpoints, retry handling and quarantine.
6. **Monitor and revoke:** both parties can inspect health, freshness, coverage, rejected records and bounded error details. The institution can revoke a connection or credential independently; revocation must stop new access and be reflected in active worker authorization.

Every lifecycle transition is actor-attributed, timestamped, versioned and auditable. Production promotion is an explicit two-sided gate: certified publisher/version plus institution-authorized connection.

## 6. Third-party publisher and certification policy

Third-party development is allowed from the start in the developer sandbox. Production is restricted to certified integration publishers and institution-authorized connection instances.

| Environment | Development | Data and access |
|---|---|---|
| Developer sandbox | Helixis and registered third-party developers | Synthetic fixtures and isolated test tenants only |
| Certification | Publisher and Helixis reviewers | Approved test environments and synthetic/de-identified test fixtures under an approved process |
| Production | Certified publisher versions | Institution-authorized connection, facility, resource and scope only |

Certification evaluates authentication and authorization, credential handling, tenant/facility isolation, subject identity collision quarantine, source identity/version/timestamp/provenance preservation, schema conformance, malformed input, idempotency/replay/retry safety, completeness and conflict behavior, auditability, revocation, monitoring and incident response.

Certification is version-specific and capability-specific. Material changes to code, dependencies, scopes, protocol profile or security posture trigger review/re-certification. Certification approves an implementation, not unrestricted access or clinical trust.

## 7. Normalized source envelope

All protocol adapters should map into a common transport envelope while retaining protocol-specific source detail. The initial contract should carry:

- Tenant, facility and source-scoped subject references (opaque and validated by authorization/identity services).
- Integration ID, immutable connector publisher/version and connection/configuration version.
- Source system, source resource type, source record identifier and source version/ETag/message control ID where available.
- Source event time, source recorded/updated time, platform received time and import event time as distinct fields.
- Protocol/profile/version and declared operation/data direction.
- Canonical payload digest and a protected payload reference; a hash alone does not preserve the original source.
- Idempotency identity, correlation reference, sync job/checkpoint reference and validation outcome.
- Provenance and mapping/transform version.

The envelope is transport provenance, not a clinical assertion and not evidence of clinical truth. Raw payload retention, encryption, data minimization and retention are institution-specific decisions requiring a separate approved policy.

## 8. Mandatory safeguards

- **Identity quarantine:** ambiguous, missing or colliding patient/facility mappings are quarantined for resolution; never auto-assign based on fuzzy matching.
- **Source receipts:** every accepted or rejected import has a traceable receipt with originating system, source resource identity/version, connector/configuration version, payload digest, received time and validation result.
- **Immutable import history:** replays create auditable import attempts and link to prior events; they do not overwrite historical evidence.
- **Idempotency:** duplicate delivery does not create duplicate clinical assertions. Same idempotency identity with different content is a conflict, not an overwrite.
- **Temporal preservation:** preserve source event/recorded/effective times and precision separately from platform processing time.
- **Coverage semantics:** incomplete, unavailable and not queried are distinct. Missing records never prove clinical absence.
- **Independent revocation:** institution admins can revoke connection credentials/scopes and disable facilities without Helixis engineering intervention.
- **Least privilege:** tenant, facility, resource, operation and environment scope are enforced server-side at every request and worker execution.
- **Browser boundary:** browser clients never write trusted integration configuration, secret references, source receipts, import events or clinical evidence directly. All access goes through authenticated backend APIs with authoritative server-side membership and facility checks.
- **Firestore rules if selected:** default-deny browser access for trusted paths. Admin SDK/service identities bypass Firestore Security Rules, so backend authorization, service IAM and audit are mandatory.
- **On-premises boundary:** connector initiates outbound authenticated sessions; no direct public exposure of hospital database or inbound management port. Updates are signed, staged, rollback-capable and institution-controlled.
- **No clinical promotion by connectivity:** successful sync cannot bypass clinical evidence validation.

## 9. Initial domain boundaries

| Domain | Owns | Must not own |
|---|---|---|
| Organization & access | tenant, facility, membership, roles, capabilities | connector secrets or clinical truth |
| Developer & publisher | publisher identity, SDK/API docs, submissions, certification | hospital authorization |
| Integration registry | connector identity, versions, capabilities, status | patient records |
| Connection management | tenant/facility binding, endpoint metadata, scopes, credential references, lifecycle | secret material |
| Sync orchestration | jobs, checkpoints, retries, delivery status, health | evidence interpretation |
| Source intake | envelopes, receipts, import events, validation outcomes | clinical truth adjudication |
| Identity reconciliation | source-to-subject/facility mappings and quarantine | silent identity inference |
| Clinical evidence | assertions, provenance, coverage, temporal state, conflict preservation | integration credential management |
| Clinical intelligence | evidence-grounded context and outputs | direct source-system access or unvalidated ingestion |

## 10. Proposed implementation sequence

| Milestone | Deliverable | Acceptance boundary |
|---|---|---|
| P38 | This platform architecture and domain-boundary ADR | Product split, trust boundaries, protocol posture and unresolved decisions documented |
| P39 | Multi-tenant integration registry and lifecycle contracts | Versioned registration/state transitions, tenant/facility scope and authorization contract; no live connector |
| P40 | Connector capability, versioning and certification contracts | Capability manifest, publisher/version identity, review evidence and re-certification rules |
| P41 | Secure connection authorization and credential-reference contracts | Secret references only, least-privilege scopes, revocation and tenant/facility checks |
| P42 | Normalized source receipt and import-event contracts | Immutable source provenance, payload digest, source version, idempotency and quarantine |
| P43 | Sandbox conformance and integration validation framework | Synthetic conformance fixtures, negative security tests and deterministic acceptance reports |
| P44+ | Protocol adapters and durable sync infrastructure | Only after institutional provider, network, identity, key and operational decisions |
| Later | Evidence promotion and clinical intelligence integration | Validated imports only; no bypass of evidence/proof contracts |

This sequence establishes contracts before visual portal work. The developer portal UI should consume stable registry, publisher, certification and connection APIs rather than inventing its own state model.

## 11. Unresolved decisions — do not guess

The following remain open until accountable institutional owners approve them: identity provider and authoritative membership; hosting/data residency/region and network architecture; Firestore or alternative control-plane store; Secret Manager/KMS/HSM and key custody; durable worker/queue infrastructure; supported FHIR releases/profiles, HL7 v2 versions/message profiles, SMART launch and REST/webhook signing standards; payload retention/encryption/minimization; operational SLOs/RTO/RPO, incident response and partner support; institutional approval and certification authority.

## 12. Safety and release boundary

This ADR is an architecture and contract plan, not an implemented production integration platform. No Firestore project, Firebase environment, production identity provider, Secret Manager, connector runtime, live EHR/HIS endpoint, hospital network tunnel, real patient data integration, clinical endpoint or chart-writing capability is created or authorized by this milestone.

All demonstrations remain synthetic-data-only. Any future non-production institution integration requires explicit institutional authorization, approved test environment and data-access agreement. Production activation requires all institutional security, privacy, infrastructure, clinical governance and operational release gates to be evidenced and approved.
