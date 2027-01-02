# January 10, 2027 closed synthetic beta — execution packet

Owner and evaluator coordinator: Irtiza. Selected hosting provider: Render. Project,
region, plan, funding, access boundary, identity tenant and named institutional
reviewers still require confirmation. This selection is not evidence of a provisioned
environment, paid-service authorization or approval to expose the service.

## 1. Deployment readiness and decision record

Complete these fields before creating anything externally reachable. Reference the
provider dashboard or approved records; **never enter secrets here**.

| Field | Required evidence / decision |
|---|---|
| Render workspace, project, environment, region, cost ceiling and owner | Pending |
| Approved private access boundary and test of a denied external request | Pending |
| Exact reviewed Git commit and passing CI run / aggregate artifact | Pending release candidate |
| Approved PostgreSQL 16 target, separate migration, web and operator roles | Pending |
| DBM-007 migration/recovery rehearsal; recovery time and recovery point objectives | Pending |
| Approved OIDC test tenant, callback origins, MFA and key custody; SAML disabled unless separately approved | Pending |
| Platform operator / independent reviewer and clinician evaluator pseudonyms | Pending |
| Monitoring, incident response, support, revocation and rollback owners | Pending |
| Institutional and independent safety/security release sign-offs | Pending |

### Render deployment configuration (proposed; not auto-applied)

Follow the [P103 dedicated database and private Render deployment profile](render-staging-database.md) and [P104 hosted acceptance and DBA handoff](hosted-staging-acceptance.md). It supplies a staged migration/role/admission procedure and TLS-verified operator entry point plus an example private-service configuration. Use the [P105 Render configuration review](render-project-validation.md) for exact private service identity, manual review snapshot and DBA-reviewed web target binding. Follow the [P106 infrastructure provisioning plan](render-infrastructure-provisioning.md) for observed workspace inventory, private link and TLS constraints, conditional budget and the DBA expected route fingerprint. The [P107 CI recovery rehearsal](database-migration-recovery-runbook.md#disposable-cross-cluster-logical-recovery-p107) exercises cross-cluster logical data and role restoration and copied admission rejection. It does not substitute for real target-specific backup/PITR, recovery objectives or new approval of a recovered service. No external resources are provisioned by these repository changes; provider settings and infrastructure approvals still require independent verification.

- Use an isolated project, Node.js 24 LTS, exact reviewed revision and no automatic
  promotion from unreviewed commits. Build command:
  `npm ci --include=dev --no-audit --no-fund && npm run staging:build`.
  Start command: `npm run staging:check-release && npm run staging:check-web && node .next/standalone/server.js`.
  Set `HOSTNAME=0.0.0.0`; let the provider supply `PORT`. Copy the full prepared
  standalone directory, not only its server entry point, if delivering it to
  another Node host. No test builds, mock issuers, fixtures, runner keys or
  local Chrome profiles may be deployed.
- Keep the application behind an approved private ingress or identity-aware
  access gateway. Render private services are internal only; Render
  [inbound IP rules](https://render.com/docs/inbound-ip-rules) for internet-facing
  web services depend on workspace plan. Do not create a default publicly
  reachable web service assuming application sign-in alone is an ingress boundary.
  Select an approved ingress solution and verify denial from outside it.
- Configure the exact external HTTPS origin and OIDC callbacks in the selected
  test IdP; see [environment variables](../.env.example) and [auth onboarding](closed-beta-auth-onboarding.md).
  Use approved secret storage only; keep SAML service URLs unset unless the
  separate service and mTLS are approved. Never use a fake issuer outside the
  isolated CI runner. The runtime must receive its dedicated restricted web
  connection, not a migration or seed credential. Keep database ingress private.
- **Database compatibility is a release gate:** the current migration chain
  explicitly requires a PostgreSQL superuser for historical security DDL.
  A managed database admin identity is not necessarily a true superuser.
  Do not assume Render Postgres supports the existing migration chain (see its
  [superuser-dependent operations](https://render.com/docs/postgresql-logical-replication)).
  Before committing to a database, obtain an approved DBA-backed target and
  confirm required privileges, migration compatibility and backup/PITR support.
  If unavailable, obtain approval for a compatible isolated PostgreSQL host
  or separately redesign and validate managed-service-compatible migrations
  without editing applied checksums or weakening the security invariants.
- **Catalogue operator compatibility is a separate gate:** the existing
  `synthetic:catalogue` CLI deliberately refuses remote database targets.
  Do not relax its restrictions to seed staging. Use the separate DBA-admitted `staging:catalogue` procedure described in P103, after approval and host validation, before publishing the 30 fabricated cases. Never run CI fixtures on persistent
  staging. See [catalogue provisioning](synthetic-catalogue-provisioning.md).

### Deployment run sequence

1. Record the confirmed release candidate, approved private boundary and database
   target. Verify CI on the exact candidate and main. Configure ingress,
   identity and operational alerts before exposing any route. Use synthetic
   accounts only and ensure denied outside-boundary traffic.
2. Follow the [P104 DBA handoff](hosted-staging-acceptance.md#1-dba-acceptance-handoff-no-secrets). Run the read-only `npm run staging:database -- plan`; check the exact target, backup and manifest privately. Only after explicit approval and DBM-007 recovery rehearsal, run the explicitly confirmed `npm run staging:database -- prepare`, which applies and verifies the historical migration chain and restricted roles. No privileged credentials on the web runtime.
3. Deploy the reviewed package, verify identity callback URLs/TLS and route
   protection from inside and outside the boundary, and register approved
   synthetic identity/provider settings. Check health, errors, logs,
   session revocation and outage behavior without disclosing sensitive values.
4. Conduct owner request, independent review, activation, clinician invitation,
   verified email/MFA, explicit facility and case assignment. Publish approved
   synthetic cases under operator controls only. Exercise the browser and
   negative authorization cases on the actual host; record results separately
   from temporary CI.
5. Complete usability sessions and remediation. Freeze the exact build,
   check recovery and rollback again, review release gates and obtain sign-off.
   No external invitations before approval; no automatic email or connectors.

## 2. Human evaluation worksheet (unfilled)

P108 prepares the [offline private usability worksheet and aggregate checker](closed-beta-usability-record.md). It binds observations to the exact candidate/deployment, tracks incomplete tasks and serious issues, and never substitutes for the approved human sessions or sign-off.

Proposed small formative pilot: three to five institution-approved clinicians,
including at least one keyboard-only session and one narrow viewport session;
sample size and criteria require clinical lead ratification. Irtiza coordinates
approved people, scheduling and consent. Use participant codes such as E01;
no identity, genuine patient information, credentials or screenshots containing
sensitive data in this repository. An observer notes whether each task is
completed unassisted, with help, or failed. Use start/end times or elapsed
minutes and non-sensitive summary evidence. Stop a session on suspected
authorization/privacy breach. This is workflow usability, not clinical accuracy
or effectiveness validation.

| Task | Observer's acceptance check |
|---|---|
| T01 Invitation and sign-in | Test identity, correct organization and verified MFA; understands recovery and invitation boundaries. |
| T02 Assigned worklist | Select organization/facility, find assigned case by search/filter; understands absent/unassigned cases. |
| T03 Consistent and conflicting evidence | Finds proof and original source assertions; distinguishes conflict from verified clinical truth. |
| T04 Missing/partial/stale/unavailable evidence | Explains limitations; does not infer undocumented facts or treatment. |
| T05 Temporal/duplicate cases | Finds timing and provenance; identifies distinct vs copied assertions. |
| T06 Multiple medications | Distinguishes separate medication proofs and scoped coverage. |
| T07 Assessment and correction | Submits allowed review after MFA; can explain immutable prior review and correction request. |
| T08 Encounter brief | Finds timeline, source coverage, proof and own assessment; identifies excluded domains. |
| T09 Revocation / unavailable service | Denial is understandable; prior permissions do not restore access. |
| T10 Keyboard / narrow viewport | Skip link, visible focus, worklist controls and readable content; no clipped essential controls. |

For each evaluator/task record privately (not in source control):

| Evaluator code | Task | Build SHA | Device/input | Completed unassisted / helped / failed | Elapsed minutes | Errors / confusion | Severity | Issue reference |
|---|---|---|---|---|---|---|---|---|
| — | — | — | — | — | — | — | — | — |

Aggregate privately: completed unassisted / attempted, assistance count, median
task time where observed, distinct issues by severity and reviewer decision.
Critical = privacy/authorization breach or unsafe interpretation; high =
blocked critical workflow or unclear evidence limitations; medium =
workaround with friction; low = minor non-blocking polish. Critical or high
issues block release until remediated and retested; any ambiguity about
clinical correctness or clinical use goes to the clinical lead. Report sample
limitations. A scripted browser pass does not satisfy this human gate.

## 3. Conditional schedule (Pakistan time)

| Date | Target milestone | Accountable owner |
|---|---|---|
| Jan 2–3 | Confirm Render project, budget, private ingress, DBA/IdP compatibility, candidate package and evaluator roster | Irtiza + infrastructure/clinical leads |
| Jan 4–5 | Approved deployment, migration and recovery rehearsal, identity and synthetic case admission | Infrastructure/DBA + independent operator |
| Jan 6–7 | Hosted end-to-end validation and observed clinician usability | Irtiza + approved evaluators |
| Jan 8 | Fix/retest issues, record independent security/safety reviews | Engineering + reviewers |
| Jan 9 | Exact candidate freeze, full CI, recovery and signed go/no-go review | Irtiza + release reviewers |
| Jan 10 | Restricted synthetic beta only if all gates passed; otherwise defer | Irtiza + institution |

This is a proposed schedule, not a commitment or evidence of human availability.
A missing access boundary, incompatible migration path, unavailable reviewer
or incomplete approval means defer the launch; do not compress safety gates
to meet the date.

## 4. Release day and rollback

Record timestamp, exact SHA, deployed build reference, environment, CI run,
aggregate evidence, host-specific verification, reviewer decisions, issue
dispositions and beta expiry. Only issue approved test invitations; set clear
support and revocation contacts. Monitor authentication/availability and alerts;
approved retention applies. If a critical issue occurs, stop onboarding,
revoke access, disable ingress/service, preserve permitted audit evidence and
notify the accountable incident owner. Use only a reviewed migration-compatible
application rollback; database repair/recovery is DBA-controlled and must not
silently discard review or governance history. No real patient data, prescribing,
live chart writes, hospital connectors or uncontrolled public launch.

Current status: deployment and human evaluation **NOT performed**. Engineering
verification in temporary synthetic CI is tracked separately in the
[release checklist](closed-beta-release-checklist.md).
