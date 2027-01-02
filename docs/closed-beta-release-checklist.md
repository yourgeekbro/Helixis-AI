# P101 — Staging, usability and closed beta release decision

Owner: Irtiza. Target: 2027-01-10; this is a planning target, not an authorization or guarantee of launch.

P106: see [private staging infrastructure decision](render-infrastructure-provisioning.md). Workspace access is verified, but the service, approved network path, DBA access and hosted acceptance remain blocked; no persistent deployment or real-data authorization.

P107 extends disposable recovery to a separate PostgreSQL 16 cluster, restores logical role definitions without passwords, verifies the full migration/role profile and confirms copied admission rejection. See [recovery runbook](database-migration-recovery-runbook.md#disposable-cross-cluster-logical-recovery-p107). This does not unblock target-specific DBM-007 or authorize deployment.

## Scope and acceptance

The first closed beta is a **synthetic-only General Medicine medication-evidence and encounter-preparation workspace**. It is not a clinical decision, prescription or live patient record system. No real patient data, external source connectors, chart writes, real institutional identity credentials, live email delivery, or persistent public host are approved by the temporary GitHub Actions staging decision.

### Repeatable automated staging

The CI quality job runs the ordered database migrations, production build, real standalone Next.js, restricted PostgreSQL roles, a loopback TLS proxy, fabricated OIDC identity provider and Chrome. Every service uses a distinct OS-assigned loopback port. The fixture build substitutes only an isolated test resolver for the fabricated issuer, not a production security exception. The database and ephemeral credentials are disposable and removed.

The staging journey must pass:

- Global and tenant-scoped login, synthetic MFA, independently reviewed institutional onboarding, activation, invitation, explicit facility membership, role restrictions, session/logout checks.
- Unauthorized/unpublished cases denied, grant isolation, bounded authenticated operations, accurate proof/coverage/timing inspection, immutable V1 and V2 review events and correction proposals.
- Publication and explicit assignment of **all 30 fabricated catalogue cases**. Compare every independent fixture assessment and stored proof with the actual browser and encounter page; source assertions must not be lost, including duplicates. Worklist search, mobile layout samples for all seven scenario families, no ungranted case names or raw medication on the listing. Revoke all grants and verify disappearance/denial.
- A logical backup and restore of the disposable synthetic database to a separate independently initialized PostgreSQL 16 cluster, verify complete sampled publication/review/grant/ledger record digests, role/password exclusion and grant profiles, schema and forced RLS, and copied admission rejection; delete the archives and restore cluster. This is rehearsal of a narrow logical recovery technique, **not** DBM-007 on an institution-approved environment, managed backup/PITR validation, RTO/RPO measurement or a production rollback plan.

The quality job uploads only the strictly validated aggregate `helixis-synthetic-staging-evidence` JSON, bound to the tested commit and retained 14 days. It never uploads database dumps, logs, tokens, passwords, raw cases, identifiers, browser profile or screenshots. Check that all CI jobs (quality incl. staging, PostgreSQL incl. checksum migration chain, SAML) are green for the exact release candidate and merged main. Download the aggregate evidence from that run, record its commit and run ID in the release decision. A missing or failed evidence artifact is a no-go, not a pass.

Run locally only on an isolated Linux runner with Node, Chrome/ChromeDriver, PostgreSQL tools and OpenSSL:

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm run test:standalone
npm run test:journey
```

PostgreSQL and migration integration tests are also required; use the existing disposable CI service, never point tests at a persistent or production database.

## Verified engineering acceptance (2027-01-02 PKT)

- [P101 PR #166](https://github.com/yourgeekbro/Helixis-AI/pull/166) exact candidate `55aa69b7e7b57b76315888520b12109d03146de6`: [CI run 53208247194](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53208247194) passed, aggregate artifact ID 18428852308.
- Merged main `9ea1e0266ecec9e5ac982189b907567b97fa03e6`: [CI run 53208652077](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53208652077) passed all three jobs. General suite: 534 tests, 514 passed, 20 skipped and zero failures. Separate PostgreSQL suite: 23 passed with no skips or failures; ordered migration test: one passed. Java SAML protocol/state integration and production build passed.
- Main browser journey confirmed all 30 fabricated cases, 35 claim outcomes, seven scenario categories, case/encounter views, reviewer workflows, revocations and the isolated logical backup/restore and cleanup. The staging validator passed; [aggregate evidence artifact 18429580701](https://github.com/yourgeekbro/Helixis-AI/actions/runs/53208652077/artifacts/18429580701) was created (14-day retention). SHA-256 ZIP digest: `7c0fdec48b7385315361f17d4451eddf95ff72cf74d5df65413d025f86862038`.
- This record identifies the tested application revision. The evidence is not an external deployment, actual clinician assessment, institutional sign-off or evidence of safe patient-care performance. Disposition: automated P101 engineering acceptance **PASSED**; external closed beta **NO-GO** pending the separate gates below.

## Human usability protocol (not yet performed)

Use only fabricated examples and test identities, with an institution-approved clinician evaluator and observer. No patient identifiers, actual clinical decisions or source documents; no external invitations until approval. Test with representative keyboard-only, narrow/mobile and desktop workflows. Record duration, task completion without hints, wrong turns, comprehension, errors, severity, feedback and version, using participant pseudonyms. Do not record credentials, screens containing real data, or clinical recommendations.

| Task | Expected observable behavior |
|---|---|
| Start and sign in | Invitation-only status, correct institution selection, understandable provider/MFA recovery. |
| Find assigned cases | Search/filter and switch facility; ungranted cases are not accessible. |
| Review consistent and conflicting reports | Distinguish a stored proof from a verified clinical truth; identify discordant sources without inventing a resolution. |
| Review missing, partial, unavailable and stale coverage | Find source/time/medication scope and explain why support is not established. |
| Review temporal and duplicate cases | Inspect dates and distinct/copy-forward assertions; no loss of provenance. |
| Review multiple medications | Independently identify each proof and its status, not a patient-level treatment recommendation. |
| Assess and correct | Recent MFA required; understand immutable assessment revisions and correction/escalation vs an evidence change. |
| Prepare encounter | Locate brief, timeline, coverage, proof, uncertainties and own assessment; describe the excluded clinical domains. |
| Handle revocation and failure | Access stops, clear no-data/denied/unavailable text, no bypass and no sensitive leakage. |

Proposed acceptance criteria for owner and clinical lead to ratify: all critical safety/authorization/uncertainty tasks successful, no critical or high-severity unresolved issues, no confusion of synthetic evidence with treatment advice, and tested keyboard navigation, visible focus and text readability. Record completion metrics and limitations; a small formative usability sample is not a clinically powered effectiveness or diagnostic accuracy study.

P108 prepares a [private structured observation worksheet](closed-beta-usability-record.md) for the unperformed human evaluation, with exact deployment binding, issue/retest checks and aggregate metrics. Its successful structure check expressly requires independent reviewer judgment and establishes no approval.

## Persistent synthetic staging gate (currently blocked)

Irtiza selected Render as the target hosting provider and will coordinate approved clinician evaluators. See the [January 10 execution packet](closed-beta-execution-packet.md) for the proposed configuration, compatibility gates, evaluator worksheet and conditional schedule. The [P103 dedicated database profile](render-staging-database.md) retains the migration superuser requirement, supplies restricted role/admission controls and a separate staging manifest command, and prepares a private Render service. The [P104 hosted acceptance handoff](hosted-staging-acceptance.md) prepares candidate identity checks and read-only HTTP probes; hosted execution and evidence remain pending. Project/plan and access-boundary approval, compatible DBA target, approved IdP and named reviewers remain outstanding. No external service has been provisioned.

Temporary CI never opens a service for clinicians. Before any external closed beta, owner and institution must approve a named hosting project, environment/region, domain, private access boundary, incident and support owner, cost and data policy. Provision independently scoped roles and stable TLS; do not reuse runner credentials, mock issuer, loopback resolver, dev/demo account or superuser web connection.

1. Select a persistent isolated **synthetic** environment and approved identity provider. Configure HTTPS `HELIXIS_APP_ORIGIN`, approved provider registrations/callbacks, trusted proxy settings, SSO/MFA policy and secret-manager supplied `HELIXIS_DATABASE_URL` and transaction encryption key. See [.env.example](../.env.example) and [P100](closed-beta-auth-onboarding.md). Bind the application role to minimum privileges; authorize migration and publication roles separately. Never copy secrets to Git, chat or artifacts.
2. Approve database target and backup/recovery plan; apply and verify ordered migration ledger under approved DBA role, then grant reviewed runtime functions/table privileges. See [database runbook](database-migration-recovery-runbook.md), [migration runner](database-migration-runner.md), [catalogue provisioning](synthetic-catalogue-provisioning.md). Repeat DBM-007 with actual target's approved backup/PITR and restoration, validate RTO/RPO.
3. Deploy the exact green reviewed image/build behind approved private TLS ingress; enable provider-side protections, throttling, alerts, incident response, key rotation, audit and account/invite revocation. Verify real IdP flows using approved synthetic identities only. No production connector activation.
4. Rehearse scoped publication and operator grants for synthetic cases; repeat staging acceptance and human usability protocol. Fix discovered issues and run the full regression again.
5. Obtain independent security review including SAML and key custody, signed institutional governance/data-protection approvals, and clinical lead acceptance of **synthetic-only** use. Real-data evaluation requires a separate approved data, provenance, de-identification, adjudication and clinical safety protocol and independent evidence; no ingestion is authorized here.

## Go/no-go record

| Gate | Current disposition |
|---|---|
| Exact candidate and merged main CI plus aggregate acceptance artifact | PASSED: exact candidate and merged main CI plus validated artifact (above). |
| Temporary synthetic browser, case/proof and logical recovery acceptance | PASSED in the isolated synthetic CI run (above). |
| External persistent staging and real institution-provided test identity configuration | Not approved or provisioned. |
| Human clinician usability, clinical validation and independent safety/security review | Not performed. |
| Institutional DBA recovery/PITR, key custody, monitoring, support, signed approvals | Not complete. |
| External closed beta or launch to clinicians/hospitals | **NO-GO** until outstanding applicable gates have documented approval. |
| Live patient data or production connector use | **NOT AUTHORIZED.** |

For every approval record exact candidate SHA, environment ID, evidence reference, named owner and reviewer, decision time, limits, expiry and any remediation. Do not fabricate an approval or infer it from CI. Stop onboarding/revoke grants and take the staging service offline if a safety or security issue is discovered; preserve relevant audit evidence per approved policy. Revert application only to a reviewed, migration-compatible version; database recovery must follow the approved DBA procedure, never roll back append-only clinical history ad hoc.

A green automated CI staging acceptance can complete the P101 **engineering** work for the currently authorized temporary environment. It cannot certify human usability, clinical safety, deployment or permission to launch.
