# P94.2 — Institutional SAML key-custody and lifecycle decision record

**Status:** Draft decision template — institution decisions not supplied or approved  
**Date:** 2027-01-01  
**Applies to:** SAML SP signing, SAML handoff data-key wrapping, IdP trust material and SAML workload mTLS credentials  
**Related implementation contract:** P94.1, `SamlDataKeyWrappingProvider` and `SamlDataKeyWrappingContext`  
**Decision authority:** The participating institution(s), through their named security, infrastructure and service owners  
**Current disposition:** **BLOCKED — no production key backend or SAML activation is authorized**

## 1. Purpose and decision boundary

P94.2 records the institutional decisions that must precede a production SAML cryptographic adapter and its operational runbooks. It defines the questions, responsible institutional roles, evidence and approval gates for key ownership, isolation, provisioning, lifecycle, revocation, recovery and operations.

This is a decision record, not a vendor evaluation, architecture selection, procurement instruction, security approval or production configuration. No institution-specific answers have been supplied in this repository. Every decision field intentionally remains unresolved until the institution fills it in and approves the completed, versioned record.

The document does not select a key-management vendor, hardware security module, cloud, deployment topology, SDK, network endpoint, secret-reference format, IAM model, key hierarchy, cryptographic algorithm beyond already implemented application contracts, or service-level objective. Those choices must follow the institution's requirements and separate technical review. No cloud-specific SDK, IAM assumption, ARN, policy, account layout or endpoint is to be added as a shortcut.

P94.2 does not change the current code contract. If an approved institutional decision cannot be represented by the existing contract, the contract must be reviewed and deliberately amended in a later implementation milestone before an adapter is written. Do not encode an unapproved assumption to make the adapter fit.

## 2. Existing technical baseline and invariants

P94.1 replaced an unscoped wrapper with a provider-neutral interface. Every wrap and unwrap call receives a validated context containing:

- tenant ID;
- provider ID;
- immutable provider configuration version; and
- purpose, currently and only `IDENTITY_HANDOFF`.

Wrapping returns an opaque immutable key-version reference and wrapped data-key bytes. The reference is persisted in the existing handoff `encryption_key_id` field. Unwrap must resolve that exact reference under the same context. A mutable alias, global current-key lookup, silent rewrap, current-version substitution or fallback key is prohibited.

The current handoff implementation uses AES-256-GCM. Its authenticated associated data binds the handoff digest, tenant, provider, provider version, request, SP entity ID, ACS URL, browser-correlation digest and key reference. The wrapping provider does not receive permission to create a Helixis session or grant authorization.

The no-backend implementation rejects both wrap and unwrap. Production handoff crypto remains unavailable unless it is explicitly enabled and an institution-approved provider is supplied. This fail-closed behavior is a required baseline, not a temporary condition to work around.

The following are non-negotiable:

1. A missing, unreachable, denied, revoked, expired, unknown-reference, wrong-scope, wrong-version or malformed key operation fails closed. No local key, environment-key, software fallback, alternate provider or weaker validator may be tried.
2. Private signing-key objects and private-key bytes do not enter the application process through the signing interface. A signing provider returns signature bytes only; signing occurs within the approved cryptographic boundary.
3. Wrapped-key references identify immutable key versions. Historical ciphertext is unwrapped only through the exact stored reference and original scope.
4. Cryptographic purpose separation and least privilege apply. Signing, data-key wrapping, IdP public-key verification and workload mTLS are distinct assets and must not be conflated.
5. Helixis authentication remains distinct from authorization. A verified SAML identity does not create or alter tenant membership, facility scope, roles, granular permissions, product grants or clinical access.
6. Existing OIDC registration, login, session and authorization behavior remains unchanged.
7. SAML, the private protocol API and handoff crypto remain disabled by default. This decision record does not enable them.
8. Synthetic test keys and wrappers are disposable test fixtures only. They do not establish an institution's approved algorithm, custody model or production backend.

### 2.1 Current interface limitation to preserve

The present `SamlDataKeyWrappingContext.Purpose` currently contains only `IDENTITY_HANDOFF`. Do not add speculative purpose values, a generic key-management framework, key-administration APIs or lifecycle endpoints in P94.2. If the institution requires other independently governed cryptographic purposes, record the requirement first and create a separate, reviewed interface change.

The context currently names tenant and provider but has no explicit institution identifier. If the institution chooses institution-level isolation spanning multiple tenants, the institution and engineering/security reviewers must decide whether the adapter can enforce that boundary using an approved authoritative tenant-to-institution mapping, or whether the context contract must be extended. Do not infer or improvise that mapping in the adapter. A scope that cannot be expressed and audited must block implementation.

## 3. Cryptographic asset inventory and separation

The institution must identify an owner, custody boundary, authorized operations, lifecycle policy and audit source for each asset class. Similar-looking keys are not interchangeable.

| Asset class | Function and current boundary | Institutional decisions required |
|---|---|---|
| Helixis SP signing key | Signs SP-originated protocol material through the provider-neutral signing boundary. Private-key material must remain inside the approved signing boundary; the application receives signature bytes only. | Custodian, non-exportability requirement, permitted signing identities, scope, provisioning ceremony, rotation/overlap, revocation and audit. |
| IdP verification certificates/public keys | Public trust material used to verify signed IdP messages. These are not Helixis private signing keys and are governed through the institution-controlled, versioned provider trust registry. | Who validates and approves certificate changes, trusted-source procedure, expiry monitoring, rollover overlap, emergency revocation and evidence retention. |
| Handoff key-encryption/wrapping key (KEK or equivalent) | Protects transient handoff data keys. The provider-neutral P94.1 wrapper performs wrap/unwrap under explicit tenant/provider/version/purpose context and returns/accepts opaque key references plus wrapped bytes. | Custody owner, isolation unit, provisioning, allowed wrap/unwrap principals, key-version references, rotation, revocation, recovery and availability. Terminology does not prescribe a vendor or hierarchy. |
| Per-handoff data-encryption key (DEK) | Transient key used by the existing AES-256-GCM identity-envelope cipher. It is wrapped before persistence; plaintext key material is not a durable application record. | Confirm transient handling, memory exposure controls, disposal, backup prohibition for plaintext DEKs, and consequences of lost/revoked wrapping keys. |
| Workload mTLS private keys and certificates | Authenticate the private Next.js-to-Java service workload channel. These are transport/workload identity credentials, not SAML signing keys or handoff wrapping keys. | Workload identity owner, certificate issuance and trust, private-key boundary, rotation, revocation, outage behavior and incident response. |
| Test-only keys and certificates | Ephemeral synthetic material used by automated tests. | Ensure generation is ephemeral and isolated; ensure no test key, certificate, secret or fixture is promoted to production. |

For each class, document whether the institution or Helixis operator can request, authorize, execute, read metadata about, rotate, revoke, recover or destroy the asset. “Can administer the service” must not automatically mean “can export or use a private key.”

## 4. Ownership, approval and separation of duties

Names and organization-specific role assignments are deliberately blank. The institution must assign named people or formally managed teams, escalation contacts and substitutes before provisioning.

| Role slot | Required accountability | Named owner / team | Backup / escalation |
|---|---|---|---|
| Institutional key custodian | Owns custody policy, asset inventory, approved scope and evidence that institutional control requirements are met. | **Institution to complete** | **Institution to complete** |
| Institutional security approver | Approves the control profile, key operations, isolation choice, cryptoperiod, emergency revocation and exceptions. | **Institution to complete** | **Institution to complete** |
| Institutional infrastructure / platform operator | Executes approved provisioning, rotation, recovery and retirement procedures; cannot self-approve privileged changes. | **Institution to complete** | **Institution to complete** |
| Helixis service owner | Owns application integration, provider configuration/version coordination, fail-closed behavior, release and rollback decisions. | **Institution / Helixis to agree** | **To complete** |
| Helixis runtime operator | Operates the approved adapter and monitors its availability, denied operations, errors and lifecycle status within granted privileges. | **Institution / Helixis to agree** | **To complete** |
| Incident commander / responder | Coordinates suspected key compromise, lost control-plane availability, revocation, recovery and evidence preservation. | **Institution to complete** | **Institution to complete** |
| Audit / records owner | Defines evidence integrity, access to logs, retention, legal hold and review cadence. | **Institution to complete** | **Institution to complete** |
| Privacy / legal / procurement approver (where applicable) | Reviews jurisdiction, data residency, contracts, subprocessors, exit rights and regulatory obligations. | **Institution to complete** | **Institution to complete** |

### 4.1 Minimum separation-of-duties decisions

The institution must explicitly approve the following boundaries or document a reasoned alternative:

- The person/team requesting a privileged key operation is not its sole approver.
- Provisioning, rotation, revocation and recovery require attributable authorization and an independently reviewable execution record.
- Emergency action may be expedited under a pre-approved break-glass procedure, but must be attributable, bounded, alerted and retrospectively reviewed within an institution-approved period.
- Application runtime identities receive only the exact cryptographic operations required for their purpose and scope. They do not receive key administration, export, broad inventory or unrelated tenant/provider access unless separately justified and approved.
- Read-only audit access is separate from key-use and key-administration privileges.
- No single runtime workload can silently approve a provider configuration change and expand its own key scope.
- Operator access is periodically recertified, promptly removed on role change/offboarding and covered by privileged-access logging.

Institution-approved exceptions, their expiry, compensating controls and approvers must be recorded in the final decision artifact. A code comment or CI pass is not an exception approval.

## 5. Isolation scope decision

Choose one explicit primary isolation model and define any additional separation needed for regulated or higher-risk institutions. The alternatives below are decision options, not recommendations or defaults.

| Candidate isolation unit | Potential benefits | Risks / questions the institution must resolve | Decision |
|---|---|---|---|
| Shared service-wide custody boundary | Fewer independently administered assets and simpler service operation. | A broader compromise or administration error may cross institution/tenant boundaries; policy must prove strong scope enforcement and audit attribution. | **UNDECIDED** |
| Institution-level boundary | Aligns custody with one institution's governance, contracts and incident ownership. | Define institution membership across tenants, shared facilities, subsidiaries and migrations. Current context lacks an institution ID; authoritative mapping or a reviewed contract extension may be required. | **UNDECIDED** |
| Tenant-level boundary | Aligns key policy to Helixis tenant isolation and makes tenant offboarding/incident response more direct. | One institution may operate several tenants; decide whether those tenants require separate keys or share institutional custody. | **UNDECIDED** |
| Provider-level boundary | Separates distinct SAML IdP registrations and provider-specific trust/configuration lifecycles. | Key fragmentation and operational overhead may grow; decide whether a provider is a sufficient custody unit or only a context within institution/tenant scope. | **UNDECIDED** |
| Institution plus tenant/provider layered policy | Can represent an institutional custody umbrella with finer tenant/provider authorization. | More complex mapping, approvals, key hierarchy and audit proofs; every layer and inheritance rule must be explicit. | **UNDECIDED** |

**Institution decision:**

- Chosen primary isolation unit: **NOT DECIDED**
- Any secondary isolation dimensions: **NOT DECIDED**
- Authoritative institution-to-tenant/provider mapping source and owner: **NOT DECIDED**
- Cross-tenant/provider access policy: **NOT DECIDED**
- Evidence that the chosen scope is enforced by the adapter and independently testable: **NOT DECIDED**
- Security approver and approval reference: **NOT DECIDED**

The implementation must reject cross-scope calls even where a key service would technically permit them. No key identifier supplied by the browser, IdP message, provider metadata or arbitrary caller may select the key or expand scope.

## 6. Provisioning and activation decisions

The institution must approve a documented ceremony before a production adapter can be configured. At minimum, decide:

1. **Request and authorization:** who can request creation/import, who approves it, what ticket/change record is required, and how requester/approver separation is proven.
2. **Generation boundary:** whether each asset is generated within a controlled cryptographic boundary or imported under a separately reviewed ceremony. Decide who can initiate generation and who can attest completion.
3. **Private-key exportability:** whether each private-key class is required to be non-exportable. Any exception needs a separate risk analysis, named owner, compensating controls, explicit approval and expiry. The application must not receive private signing-key bytes.
4. **Identity and scope:** how each key is bound to institution, tenant, provider, purpose and immutable key version. The scope must be authoritative, not derived from user-supplied data.
5. **Access policy:** exact runtime workload identity, allowed operation, resource/key reference, scope constraints, environment, approval and deny behavior. Administrative policy and runtime use policy are separate.
6. **Initial trust:** how operators verify the created asset and its metadata, permitted algorithms/parameters, status, version and audit trail before first use.
7. **Activation:** who authorizes production use; what change record, smoke test and rollback plan are required; how the service is proven to remain disabled until that approval.
8. **Secret/configuration delivery:** where non-key configuration and opaque references live, who can change them, how they are versioned and how they are kept out of source control, logs and browser state. Do not fill this with vendor-specific formats in this record.
9. **Environment separation:** whether development, test, staging and production assets are distinct and how cross-environment access is prevented. Production assets must not be reused in tests.
10. **Evidence:** retain approval, execution attestation, asset metadata, immutable reference, scope, version, timestamp, actor, test results and audit-event identifiers without recording private material.

The final provisioning runbook must include preconditions, authorized actors, exact reviewed scope, success criteria, denial/failure behavior, cleanup of partial provisioning and rollback. Do not create a production key or credential as part of P94.2.

## 7. Rotation, versioning and overlap

The institution must define per-asset rotation policies; one common period need not apply to every asset. No numeric cryptoperiod, overlap duration, notification lead time or deadline is assumed here.

For each asset class, decide:

- cryptoperiod and event-driven rotation triggers;
- who proposes, approves and executes rotation;
- how a new immutable version/reference is created and verified;
- how new operations switch to the new version;
- whether and for how long old versions remain available for operations on existing records;
- what evidence proves that old versions are no longer used;
- how provider configuration version changes interact with key version changes;
- how outstanding SAML transactions, unused handoffs, stored encrypted handoffs and sessions are handled;
- how rollback is performed without re-enabling a revoked or compromised key;
- how rotation is tested in a non-production environment and during a controlled overlap;
- how operators detect stale references, unexpected old-key use and failed unwrap operations.

### 7.1 Required data-key reference behavior

New wrap operations use the institution-approved active immutable key version for the exact request context. The application persists the returned immutable reference. Every later unwrap uses that exact persisted reference and exact tenant/provider/provider-version/purpose context.

A rotation must not rewrite a stored reference into a mutable alias and must not silently replace the historical wrapping key with whichever key is current at read time. If historical unwrap is no longer permitted, the operation fails closed and the institution follows the approved data-disposition/recovery process.

If provider configuration version changes, the existing transaction/version invalidation behavior remains authoritative. Do not make a stale SAML transaction valid merely to smooth a key rotation. Any adjustment to transaction invalidation needs separate protocol-security review.

### 7.2 Rotation plan fields

- Asset class and scope: **NOT DECIDED**
- Cryptoperiod / trigger: **NOT DECIDED**
- Notice and overlap period: **NOT DECIDED**
- Approver / executor: **NOT DECIDED**
- Old-version read/unwrap policy: **NOT DECIDED**
- Outstanding transaction and handoff treatment: **NOT DECIDED**
- Rollback and evidence procedure: **NOT DECIDED**

## 8. Revocation, disablement and compromise response

Revocation is distinct from ordinary rotation and from IdP signing-certificate lifecycle. P89.7 already governs versioned IdP trust-certificate rollover/revocation in the SAML provider registry. This record governs Helixis SP signing, handoff wrapping and mTLS credential custody. Do not conflate the two.

The institution must define:

- who may declare a key or credential compromised, suspected, lost, misused or no longer trusted;
- who can authorize emergency disable/revocation, and the break-glass path if approvers are unavailable;
- maximum decision/propagation time and how propagation is measured;
- how active sessions, pending AuthnRequests, stored handoffs and in-flight operations are treated;
- how denied use is enforced across all instances, caches and replicas;
- how the exact key reference is marked unusable and how revocation evidence is retained;
- how a replacement asset is provisioned and approved;
- whether and how exposed data, signed material or identity handoffs are assessed for impact;
- who is notified and under what contractual/regulatory timetable;
- how forensic evidence, logs and audit records are preserved;
- how recovery from a false-positive revocation is approved without weakening the fail-closed default.

A revoked, disabled, expired or unknown key reference must never be accepted because another key is active. Do not fall back to the previous key, a new current key, a local copy, an environment variable or a different provider. A denied unwrap means the associated handoff cannot be consumed; a new SP-initiated authentication may be required according to the approved incident policy.

**Compromise response fields:**

- Incident commander and 24/7 contact route: **NOT DECIDED**
- Revocation authority and break-glass approvers: **NOT DECIDED**
- Propagation objective and evidence: **NOT DECIDED**
- Transaction/session/handoff disposition: **NOT DECIDED**
- Notification and regulatory assessment owner: **NOT DECIDED**
- Replacement provisioning and independent verification: **NOT DECIDED**
- Post-incident review owner and deadline: **NOT DECIDED**

## 9. Recovery, backup and disaster recovery

Recovery requirements must distinguish the cryptographic key, wrapped DEK, encrypted handoff record, service configuration, provider registry and workload credential. Recovering a database backup does not prove that the required wrapping key is available or that it is still authorized.

The institution must explicitly decide:

1. Whether the wrapping/signing asset is recoverable, replicated, escrowed or intentionally irrecoverable, and who controls that mechanism.
2. Whether any private-key backup/export is permitted. Non-exportability and recovery must be evaluated together; do not invent a software copy as a fallback.
3. How the institution restores access to an immutable key version without changing its identity, scope or audit provenance.
4. Whether wrapped data keys and encrypted handoff rows are included in database backup/restore, how retention aligns, and how restored references are validated.
5. How the system behaves when the data store is restored but the key service is not, or vice versa. Until exact key access is verified, affected unwrap operations remain unavailable.
6. How backup copies, replicas, exports and recovery media are protected, retained, expired and destroyed.
7. How dual control, independent approval, integrity verification and audit work during disaster recovery.
8. How RTO/RPO and service availability targets are determined and approved by the institution; no target is inferred here.
9. Whether old wrapped data may be permanently unrecoverable after revocation/destruction and what approved retention/deletion process follows.
10. How a recovery exercise is performed using synthetic or approved non-production data without exposing production private key material.

A recovery procedure may restore availability only with the same approved trust and scope. It must not bypass revocation, re-enable compromised material or choose a new key by alias to decrypt historical data.

### 9.1 Recovery evidence

- Approved backup/recovery design and data-flow diagram: **NOT DECIDED**
- Recovery custodian and independent approver: **NOT DECIDED**
- RTO/RPO and measurement basis: **NOT DECIDED**
- Restore test frequency and evidence owner: **NOT DECIDED**
- Behavior when key or database is unavailable: **FAIL CLOSED; operational details NOT DECIDED**
- Retention/deletion/crypto-erasure procedure: **NOT DECIDED**
- Recovery exercise report and sign-off location: **NOT DECIDED**

## 10. Availability, failure handling and operations

The institution must set measurable operational objectives for each critical cryptographic operation and approve the operational profile. Do not copy SLOs from another service or use a developer-selected timeout as an institutional commitment.

The approved profile must cover:

- wrap, unwrap and signing availability and latency objectives;
- maximum bounded request duration and retry policy;
- concurrent request/capacity envelope, throttling and dependency saturation;
- maintenance windows, planned key operations and overlap;
- monitoring for unavailable/denied/revoked/expired key references, scope mismatches, unexpected version use, latency, throttling and audit-sink failures;
- on-call coverage, severity classification, paging, escalation and service ownership;
- dependency outage and partial outage behavior;
- restoration verification and reconciliation after outage;
- change windows, maintenance announcements and rollback;
- periodic access recertification and review of key-use/admin activity;
- time synchronization and reliable event ordering for audit;
- operational support model, support contacts, contractual response and exit assistance.

Runtime failures must not expose issuer/subject/tenant/provider existence to a browser. The application returns bounded generic failures while internal evidence records a safe reason code and correlation reference. Do not log raw SAML assertions, identity envelopes, secrets, plaintext DEKs, private keys, browser correlation values or credential contents.

If the wrapping service, signing provider, trust registry, database, mTLS identity or required audit dependency is unavailable, the relevant operation fails closed. Retry only under an explicitly bounded policy; retries must not turn an ambiguous result into duplicate transaction consumption or key substitution.

## 11. Audit, evidence and records retention

The institution must define the required events and retention period before production. At minimum, evidence should cover:

- request, approval and execution of provisioning/import/generation;
- key asset identity, immutable version reference, scope, purpose, status and lifecycle state transitions;
- each privileged administrative action and each denied administrative request;
- runtime wrap, unwrap and signing operations, with only approved non-secret metadata and safe result codes;
- rotation start, overlap, cutover, last use of old version and retirement;
- revocation/disablement trigger, authorization, propagation and failed-use attempts;
- recovery requests, approvals, restores, tests and outcomes;
- changes to runtime access policy, workload identity and trust;
- emergency access, break-glass action and retrospective review;
- access recertification, evidence export, legal hold, retention expiry and destruction.

The evidence system must provide attributable actors/workloads, trustworthy timestamps, integrity protection, least-privilege read access, export for audit and retention enforcement. The institution decides whether evidence must be immutable/WORM or meet another formal records control. Audit events must not contain key material, credentials, raw protocol payloads or patient/clinical content.

A missing audit event, failed required audit write or unverifiable lifecycle action must be handled according to an explicitly approved fail-closed policy. Telemetry is not a substitute for security audit.

## 12. Jurisdiction, contractual and institutional requirements

Before adapter procurement/configuration, record the approved position for:

- data and key residency, including backups, replicas, support access and disaster-recovery locations;
- jurisdiction and cross-border access constraints;
- applicable legal/regulatory and institutional security standards;
- data classification and encryption requirements;
- subprocessors, support personnel access, audit rights and incident-notice obligations;
- service availability, maintenance, vulnerability notification and support response commitments;
- ownership of keys and ciphertext on contract termination;
- portability, transition assistance, deletion attestations and exit/escrow rights;
- evidence access, retention, legal hold and independent audit;
- institutional approval required for algorithm, configuration, adapter or supplier changes.

**Institution-specific legal, privacy and procurement determinations:** **NOT DECIDED**. No jurisdictional conclusion or compliance certification is asserted by this document.

## 13. Decision register and gate matrix

The institution must complete each row. A blank owner, decision, evidence or approval is an unresolved gate. “Not applicable” requires a rationale and named approver; it is not a silent omission.

| ID | Required decision | Accountable role | Current status | Evidence / approval reference |
|---|---|---|---|---|
| KC-01 | Key ownership, custodianship and separation of duties | Institutional key custodian / security approver | BLOCKED — not decided | **TO COMPLETE** |
| KC-02 | Primary and secondary isolation unit; institution-to-tenant mapping | Institutional security approver | BLOCKED — not decided | **TO COMPLETE** |
| KC-03 | Asset inventory and purpose separation | Key custodian / Helixis service owner | BLOCKED — not decided | **TO COMPLETE** |
| KC-04 | Provisioning/generation/import ceremony and activation approval | Key custodian / infrastructure operator | BLOCKED — not decided | **TO COMPLETE** |
| KC-05 | Runtime workload identity and least-privilege operations | Security approver / Helixis runtime operator | BLOCKED — not decided | **TO COMPLETE** |
| KC-06 | Cryptoperiods, rotation, overlap and old-version read policy | Key custodian / security approver | BLOCKED — not decided | **TO COMPLETE** |
| KC-07 | Revocation authority, emergency action and propagation | Incident commander / security approver | BLOCKED — not decided | **TO COMPLETE** |
| KC-08 | Backup, restore, recovery and irrecoverability policy | Key custodian / infrastructure operator | BLOCKED — not decided | **TO COMPLETE** |
| KC-09 | Availability, outage behavior, on-call and service objectives | Service owner / runtime operator | BLOCKED — not decided | **TO COMPLETE** |
| KC-10 | Audit events, integrity, retention and evidence access | Audit / records owner | BLOCKED — not decided | **TO COMPLETE** |
| KC-11 | Residency, legal, procurement, contracts and exit requirements | Privacy / legal / procurement approver | BLOCKED — not decided | **TO COMPLETE** |
| KC-12 | Independent adapter design review and adversarial tests | Independent security reviewer | BLOCKED — not reviewed | **TO COMPLETE** |
| KC-13 | Production activation, rollback and institution sign-off | Institutional security approver / service owner | BLOCKED — not authorized | **TO COMPLETE** |

### 13.1 Required completion fields for every decision

- Decision ID:
- Decision statement and selected option:
- Alternatives considered and reason for selection:
- Scope (institution, environment, asset class, tenant/provider where applicable):
- Accountable owner:
- Requester / executor:
- Independent approver:
- Effective date and review/expiry date:
- Operational procedure and rollback:
- Evidence artifact IDs/links:
- Residual risks and compensating controls:
- Explicit approval reference/signature:

## 14. Implementation and activation gates

The following sequence is required. Later stages do not imply earlier stages are complete.

| Gate | Required completion evidence | Current state |
|---|---|---|
| G0 — Institutional decision record | All KC-01 through KC-11 completed, named owners/approvers, signed decision version | **BLOCKED** |
| G1 — Contract fit review | Security/architecture review proves the approved isolation and purpose model fits P94.1; any needed interface amendment is separately approved | **BLOCKED** |
| G2 — Adapter design | Provider-neutral adapter design, threat model, least-privilege matrix, error semantics, key-reference semantics, lifecycle integration and rollback reviewed | **BLOCKED** |
| G3 — Independent validation | Independent reviewer inspects implementation, dependencies, operations, positive/negative tests, concurrency, outage and revocation behavior | **BLOCKED** |
| G4 — Institutional provisioning | Approved production asset provisioning ceremony and evidence completed outside this code-only decision record | **BLOCKED** |
| G5 — Operational rehearsal | Rotation, revocation, key outage, restore, incident response and audit exercises completed with approved evidence | **BLOCKED** |
| G6 — Production authorization | Separate explicit institution approval for the exact version/configuration/environment and SAML activation | **BLOCKED** |

No P94.2 document completion, GitHub review, CI success or developer approval may set G4 or G6 to approved. Production activation requires all applicable institutional gates and a separate authorization. SAML remains disabled by default until then.

## 15. Institution approval record

**Institution legal name:** NOT PROVIDED  
**Institution key custodian:** NOT PROVIDED  
**Institution security approver:** NOT PROVIDED  
**Helixis service owner:** NOT AGREED  
**Decision record version / immutable artifact reference:** NOT COMPLETED  
**Isolation decision:** NOT DECIDED  
**Approved asset classes and purposes:** NOT DECIDED  
**Approved provisioning and lifecycle procedures:** NOT DECIDED  
**Approved recovery and incident procedures:** NOT DECIDED  
**Approved operational profile:** NOT DECIDED  
**Independent reviewer and report reference:** NOT PROVIDED  
**Decision:** **BLOCKED — NO PRODUCTION KEY-CUSTODY APPROVAL**  
**Signature / ticket / contract / board reference:** NOT PROVIDED  
**Effective date / next review date:** NOT PROVIDED

This signature block must be completed by authorized institutional representatives after reviewing the full record. Repository maintainers cannot sign on the institution's behalf.

## 16. Explicit non-decisions and non-scope

P94.2 does not:

- select a vendor, KMS/HSM product, cloud provider, SDK or hosting platform;
- define a cloud account, IAM role/policy, ARN, network endpoint, region, tenant account layout or secret-reference syntax;
- implement or configure a production key backend;
- provision, import, export, rotate, revoke, recover or destroy any production key;
- add new cryptographic purposes to the P94.1 enum or introduce a generic key-administration API;
- change SAML protocol behavior, OIDC behavior, database schema or migration history;
- enable SAML, its private protocol API or handoff crypto;
- grant membership, facility scope, roles, permissions, product access or clinical access;
- substitute a test wrapper, local file, environment key or software key for an unavailable approved backend;
- claim institutional approval, independent review, regulatory compliance or production readiness.

The next implementation decision can be made only after the institution completes this record. If a selected isolation or lifecycle requirement is not represented by the current interface, stop and propose a narrow, separately reviewed contract change; do not add a premature vendor integration.

## 17. Review and change control

Treat this record as a versioned institutional control artifact. Re-approval is required after a material change to isolation scope, key purpose, custody/ownership, adapter, runtime identity, provisioning, rotation, revocation, recovery, residency, contractual terms or incident model. Retain prior approved versions and associated evidence according to the institution's records policy.

A repository copy is a working reference only. The institution must identify its authoritative signed record system and ensure that the approved version can be correlated with the deployed adapter/configuration without storing private key material or secrets in source control.


## P94.3 implementation evidence addendum

The repository now contains consumer-side tests described in [P94.3 — SAML handoff key-provider conformance assurance](saml-key-provider-conformance.md). These tests do not close any institutional decision or production gate. The test-only provider fixtures are deliberately non-cryptographic; actual adapter authorization, lifecycle, rotation/revocation propagation, recovery, availability and audit evidence must be generated against the exact institution-approved implementation and configuration. G0–G6 remain BLOCKED until the institution completes and signs the record and each later gate is separately evidenced.


## P94.4 implementation evidence addendum

P94.4 documents the buffer ownership and plaintext-key lifetime contract at the application SPI. Wrap input is borrowed and must not be retained or mutated by an adapter; the caller clears it after return or exception. Unwrap returns a fresh mutable array whose ownership transfers to the caller and which is cleared after AES-GCM success or failure. The cipher generates its DEK directly into its method-owned byte array, avoiding an intermediate JCE `SecretKey` copy.

These controls reduce avoidable application-level copies but do not establish JVM/JCE-wide or hardware zeroization. The institution-approved adapter must provide implementation/runtime-specific evidence for its own internal buffers, logging/diagnostics and cryptographic boundary. No institutional decision or production gate is satisfied by this addendum.
