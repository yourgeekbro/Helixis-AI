# P108 preparation — private hosted usability observation worksheet

This is an offline preparation for hosted acceptance gate A08 and the existing
[T01–T10 protocol](closed-beta-execution-packet.md#2-human-evaluation-worksheet-unfilled).
It does not conduct sessions, contact a service, authorize evaluator invitations,
authenticate observers, or approve clinical effectiveness or release.
**Persistent staging, approved human evaluation and independent sign-off remain
unperformed.** Only approved synthetic cases and identities may be used.

## Before collecting observations

The existing proposed cohort is three to five approved evaluators, including a
keyboard-only session and a narrow-viewport session. The clinical lead and owner
must first ratify the protocol and cohort, obtain institutional approval and
consent, and assign observers. The checker conservatively requires every planned
evaluator's ten final-candidate task observations, each successful and with the
worksheet's acceptance check met; assistance is counted separately with no
invented success-rate threshold. If the ratified protocol differs, agree a
separately reviewed change rather than omitting tasks or evaluators. Begin
human evaluation only after hosted staging, identity/access and evaluation
authorization gates are independently verified.

Keep the roster, protocol approval, actual provider deployment ID, consent,
detailed notes, incident reports, retest records and evidence in approved private
records. This tool accepts only opaque codes and enumerated outcomes, not names,
email, URLs, patient details, screenshots, tokens or free text. Even coded
results remain private. Never commit worksheets or summaries or place actual
participant/approval records in GitHub Actions, chat or shared logs.

## Create the blank worksheet

On an approved POSIX review workstation using a reviewed checkout and a private
owner-only directory outside that checkout, set these non-secret bindings from
the independently reviewed release record:

| Setting | Binding |
|---|---|
| `HELIXIS_RELEASE_EXPECTED_COMMIT` | Exact 40-character deployed candidate SHA |
| `HELIXIS_USABILITY_ENVIRONMENT_REF` | Non-sensitive environment alias |
| `HELIXIS_USABILITY_DEPLOYMENT_REF` | Distinct non-sensitive alias mapped privately to the exact provider deployment |

Aliases must start with a lowercase letter and contain 3–63 lowercase letters,
digits, underscores or hyphens. Do not enter actual hostnames, names or secrets.
Independently check the provider's actual running SHA/deployment ID and private
access boundary; the offline tool does not verify the deployment or the alias
mapping. A different deployment, even with the same commit, requires fresh
independent review and a new record.

```sh
# Choose the ratified cohort size; the private directory must already exist.
npm run staging:usability -- template /private/helixis/observations.json --evaluators 3
```

Count 3, 4 or 5 is the planned cohort, not the number of completed sessions.
The command creates every evaluator/task row with NOT_ATTEMPTED / NOT_OBSERVED,
no timestamps or approval. Exclusive creation prevents overwrite. The command
is refused in GitHub Actions and a Render runtime. After editing privately,
preserve owner-only file permissions. No fixture is a real observation.

## Complete the private worksheet

Use the T01–T10 observer acceptance checks in the execution packet. Keep every
planned evaluator and task, including failed, stopped and unattempted tasks.
The checker rejects added fields and arbitrary text.

- `protocolApprovalRef`: opaque REF- code followed by 4–24 uppercase letters
  or digits; `protocolRatifiedAt`: actual approval time in UTC ISO format with
  milliseconds and Z. Both null while pending.
- Unique evaluator codes E plus two digits; for attempted sessions enter actual
  observer alias O plus two digits, exact observed commit and deployment alias,
  and actual session completion time (UTC ISO with milliseconds and Z, on/after
  ratification). Set keyboardOnly/narrowViewport only for the mode actually
  used. Each counts only for a completed accepted session. Never-attempted rows
  retain null metadata and false flags.
- Outcomes: UNASSISTED, HELPED, FAILED, NOT_ATTEMPTED. Acceptance checks: MET,
  NOT_MET, NOT_OBSERVED. Record MET only when the observer confirms the
  corresponding task acceptance check, not merely completion of an action.
  Enter actual elapsedSeconds (positive whole seconds, max four hours per task)
  or null if untimed. Unattempted tasks have no timing or observed acceptance.
  Failed tasks or unmet checks must reference at least one issue.
- `issueRefs`: unique I plus three digits, pointing to top-level issues.
  Include pertinent earlier-candidate issues in the register; preserve original
  observations and history privately. Empty issueRefs means no recorded issue
  for the observation, not independent approval.
- Each issue has issueRef, severity (CRITICAL, HIGH, MEDIUM, LOW per the
  execution packet), reportedAt (UTC ISO), reportedCommit, evidenceRef
  (opaque REF code), disposition (OPEN or REMEDIATED_AND_RETESTED), and
  retest (null while open). Retested items require candidateCommit,
  deploymentRef, observedAt, reviewerCode (R plus two digits), evidenceRef,
  and result MET. The retest must actually correspond to the exact final
  deployment, at or after issue discovery; the tool cannot authenticate it.
  Retesting an issue does not change a failed final-candidate observation into
  a pass. Preserve the original controlled record and review actual
  final-candidate re-observations; never erase failures to manufacture a pass.
- Stop and escalate on suspected authorization, privacy or unsafe
  interpretation problems. The independent reviewer determines severity
  and actual remediation. Open critical/high issues block the usability
  handoff; medium/low still require release-review disposition.

## Summarize

```sh
npm run staging:usability -- summarize /private/helixis/observations.json
```

The checker validates structure, exact deployment bindings, timestamps,
evaluator/task/issue uniqueness and linked retest records. It emits only
aggregate attempted/unassisted/helped/failed/unattempted counts, per-task
median seconds among actually timed observations (null if none), timing sample
sizes, unmet/unobserved acceptance counts, accessibility coverage, issues by
severity/disposition, fixed blockers and the file SHA-256 (private integrity
reference, not an authenticity proof). It never outputs evaluator/observer
codes, issue IDs, approval refs or individual observations.

- INCOMPLETE_OR_BLOCKED (nonzero exit): pending protocol, incomplete or
  unsuccessful task/acceptance observations, missing accessibility samples,
  or open critical/high issue.
- OBSERVATIONS_COMPLETE_REVIEW_REQUIRED (zero exit): the supplied record meets
  the proposed structural checks. **Not approval.** Human sign-off, evidence
  review, observed hosted deployment, safety/security review, and all A01–A09
  requirements remain necessary.
- Malformed, oversized, public-permission or mismatched input fails without
  echoing contents or path. Unknown fields are rejected to minimize data
  exposure; this is not a general sensitive-data detector.

Retain original controlled records and compare their aggregate, including
assistance, timing sample sizes, safety-critical checks and the limitations
of a small formative sample. Even a complete structured record returns
humanUsabilityApproval: NOT_ESTABLISHED and releaseDecision: NOT_AUTHORIZED.
No real-patient data or clinical-effectiveness claim is authorized.
