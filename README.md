# Helixis AI

**An intelligence layer to help clinicians eliminate consultant blindness.**

Helixis is being built around two capabilities:

- **Clinical State Reconciliation (CSR):** reconstruct a time-aware, coverage-aware clinical state while preserving conflicting source assertions.
- **Evidence-Bound Clinical Outputs (EBCO):** produce clinician-facing statements with claim-level, inspectable evidence and deterministic proof checks.

## Current engineering status

See the maintained [current engineering status and delivery sequence](docs/current-engineering-status.md) for the consolidated implementation baseline, validation evidence and remaining release gates. The description below records the original demonstration foundation.

## Current application

The initial interface is a responsive synthetic-data clinical intelligence workspace with:
- Workspace overview and patient directory preview
- Explicit Supported, Conflicted, Partial and Stale clinical states
- Reconciliation queue and patient context drawer
- Evidence integrity indicators and source coverage
- Patient search and state filtering

All patient names, identifiers, clinical examples, queue items and metrics are fabricated demonstration data. They are not real patient records or measured product performance.

## Product direction

The first workflow is consultant encounter preparation for complex General Medicine OPD patients. The first technical vertical slice should focus on medication lifecycle reconciliation and evidence proof contracts before expanding to more clinical domains.

## Safety boundary

This is a demonstration shell, not a validated clinical decision-support system. It does not connect to a hospital system, generate medical advice, write to a chart, or make autonomous clinical decisions. Future clinical data access must be read-only by default, institutionally authorized, server-side scoped and auditable. Missing or unavailable sources must never be presented as proof that a condition, medication or event does not exist.

## Clinical domain foundation

The first medication evidence domain primitives are being introduced under `lib/domain/clinical`. They preserve source assertions, separate clinical effective time from source-recorded time, represent coverage explicitly, and keep order, dispense, administration and patient-reported events distinct. See [the clinical domain model specification](docs/clinical-domain-model.md).

The current domain model and fixtures are engineering foundations only. They are not clinically validated and do not provide medication recommendations.

## Medication reconciliation engine

The P2 service in `lib/domain/clinical/reconciliation.ts` groups medication evidence conservatively, flags exact source-record duplicates without removing them, and tracks human review coverage separately from the evidence state. See [the reconciliation specification](docs/medication-reconciliation.md). It does not choose a clinically correct medication list or make treatment recommendations.

## Evidence-bound clinical claims

The P3 proof contract in `lib/domain/clinical/claim-proof.ts` evaluates structured medication-status claims against complete source assertions, provenance, temporal validity, declared source coverage, and freshness. Claim wording is generated from structured fields, and proof output carries inspectable source references. See [the evidence-bound claim specification](docs/evidence-bound-claims.md). A `PROVEN` result means supported under the supplied evidence contract, not proof of adherence or clinical appropriateness.

## Evidence inspection workspace

The current P4 patient drawer consumes the medication reconciliation and claim-proof services for one explicitly synthetic example. It shows the proof state, individual checks, reasons, and source assertion provenance. See [the evidence inspection UI specification](docs/evidence-inspection-workspace.md). Other demo patients do not inherit that fixture.

## Clinician review prototype

The P5 synthetic evidence panel includes a local-only review interaction that creates a typed decision, updates review coverage through the reconciliation service, and keeps the evidence state separate. It is ephemeral and not a durable audit record. See [the clinician review prototype specification](docs/clinician-review-prototype.md).
