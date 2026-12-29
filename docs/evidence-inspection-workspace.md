# Evidence inspection workspace — P4

**Status:** UI integration on synthetic demonstration evidence  
**Scope:** Patient drawer evidence proof and source inspection  
**Non-goal:** Live patient integration or clinical decision support.

## User-visible flow

For the synthetic Ahmed Khan demonstration record, the patient drawer now shows:
- a structured medication-status claim generated from the P3 claim contract;
- the deterministic proof state;
- the P1 reconciliation state;
- human review coverage from the P2 reconciliation result;
- individual proof checks for evidence completeness, provenance, temporal context, source coverage, freshness, assertion agreement, and expected-status support;
- proof reasons and source assertion provenance (source kind, display label, source-local record ID, status, effective time, recorded time, and assertion ID).

The source assertion status is shown as the source's own `ACTIVE`, `STOPPED`, or `UNKNOWN` value. It is intentionally not rendered using the separate reconciliation-state component.

Other synthetic patient rows show an explicit message that no patient-specific proof fixture is wired. The app does not reuse Ahmed Khan's fixture for another patient.

## Data flow

`syntheticMedicationAssertions` + synthetic source coverage
→ `reconcileMedicationEvidence`
→ `proveMedicationStatusClaim`
→ evidence proof and source inspector in the patient drawer.

The current fixture deliberately contains contradictory ACTIVE and STOPPED source assertions, so the claim is shown as CONFLICTED. The panel is a visualization of the domain service outputs, not an independent UI calculation.

## Safety boundaries

- Every displayed patient and source record remains fabricated demonstration data.
- No EHR/HIS connector, live patient identifier, server-side persistence, chart write, or autonomous clinical action is introduced.
- The UI does not mark a conflict resolved or change a source assertion.
- The proof panel explains why a claim is not supported; it does not provide medical advice.
- Other patient rows explicitly avoid borrowing the single proof fixture.

## Follow-up

- Add clinician review interaction backed by a persisted, auditable decision record (not a local-only resolved toggle).
- Replace the fixture with authorized, read-only, server-side scoped clinical data only after privacy, tenancy, security, audit, and institutional governance controls are designed.
- Add empty/loading/error states for live data when an approved integration exists.
