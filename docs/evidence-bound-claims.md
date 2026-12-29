# Evidence-bound clinical claims — P3

**Status:** Initial deterministic proof contract  
**Scope:** Medication-status claims at an explicit clinical as-of time  
**Non-goal:** Proving medical truth, adherence, treatment appropriateness, or patient outcomes.

## Contract

A medication-status claim includes:
- stable claim ID and structured claim fields; the displayed statement is generated from the medication identity, expected status, and as-of time so free text cannot contradict the proof fields.
- a conservative medication identity;
- expected source-asserted status;
- explicit clinical `asOf` time;
- IDs for every supplied assertion matching that medication identity;
- explicit source IDs, coverage scope, and required coverage period.

A proof is not attempted from a partial citation list. The supplied claim evidence IDs must exactly cover all assertions for that medication identity in the supplied evidence set. This prevents a caller from omitting a contradictory assertion and obtaining a misleading positive result.

## Proof statuses

- **PROVEN:** every cited assertion has valid provenance and temporal context; every required source has complete and fresh coverage for the declared period; active source assertions agree at the claim's as-of time; and they support the expected status.
- **CONFLICTED:** effective source assertions disagree at the claim's as-of time.
- **PARTIAL:** required source coverage is missing/incomplete, or an effective assertion is unknown.
- **STALE:** the latest effective assertion or required coverage query is outside the configured freshness window.
- **UNPROVEN:** evidence is absent/incomplete, citations are missing/extra, provenance or temporal context is invalid, no assertion is effective at the claim time, or the expected status is unsupported.

The primary status is accompanied by independent boolean checks, source-level evidence references, and human-readable reasons.

## Deterministic rules

1. Claim time is distinct from proof evaluation time.
2. An assertion is effective at time `t` when `effectiveFrom <= t < effectiveTo`; a null end is open-ended.
3. Only assertions effective at the claim's `asOf` time participate in status agreement.
4. Every supplied assertion for the medication identity must be cited, not just the assertions that support the desired output.
5. Each declared source coverage requirement must be satisfied by a complete coverage record whose period contains the required period.
6. Assertion freshness is measured from the latest effective assertion's source-recorded timestamp. Coverage freshness is measured from its query timestamp.
7. Proof output retains assertion IDs and source record provenance for inspection.

## Safety boundaries

- `PROVEN` means the statement is supported by the supplied, declared evidence under the implemented deterministic rules. It does not mean the medication is being taken, is appropriate, or is clinically correct.
- A source order, dispense, administration, or patient report must not be substituted for another event type. This P3 contract currently proves only a source-asserted medication status.
- No generative model is allowed to upgrade an unproven/conflicted/partial/stale claim into PROVEN.
- No patient identifiers, live clinical data, EHR/HIS connection, chart write, or autonomous action are introduced.

## Known limitations

- The proof checker is deliberately narrow: medication status only.
- Coverage requirements are explicit caller-supplied contracts; a production source registry and completeness policy are not yet connected.
- Medication identity still depends on supplied concept IDs or conservative exact fallback keys.
- This is an engineering proof contract, not a clinically validated policy or certification.
