# Clinical domain model — P1

**Status:** Initial implementation specification  
**Scope:** Medication lifecycle evidence only; synthetic data only  
**Non-goal:** This model does not determine what a patient should take, establish adherence, or make a prescribing decision.

## Core rule

Helixis stores what each source asserted, when the assertion was clinically effective, when it was recorded, and which source supplied it. Reconciliation is a derived view over those immutable assertions. It must not silently replace source records with a single normalized medication status.

## Domain objects

- **Evidence source:** source kind, display label, source-local record reference, organization (if known), and capture timestamp.
- **Medication assertion:** medication display/concept, source-asserted status, temporal context, source reference, and optional verbatim source text.
- **Temporal context:** `effectiveFrom` / `effectiveTo` describe the asserted clinical validity interval; `recordedAt` describes when the source recorded the assertion. These are separate clocks.
- **Coverage record:** source, requested scope and period, query time, completeness, and explicit limitations. Missing coverage is not a negative finding.
- **Lifecycle event:** a typed order, dispense, administration, or patient/caregiver report. Each event retains its source and event/recording timestamps. Event types are not interchangeable: a dispense does not prove ingestion, and an order does not prove administration.
- **Reconciliation decision:** an auditable human action with actor, role, timestamp, rationale, and referenced assertion IDs. It does not mutate the original assertions.

## Evidence states

The assessment returns a primary state and independent signals:

- **CONFLICTED:** at least two determinate source assertions disagree. This takes precedence in the primary label, while partial-coverage and stale signals remain visible.
- **PARTIAL:** coverage is missing or not complete, or there is no determinate evidence to support a stronger state.
- **STALE:** the latest recorded assertion is older than the configured freshness window.
- **SUPPORTED:** at least one determinate assertion exists, all determinate assertions agree, coverage is present and complete, and evidence is within the configured freshness window.

Unknown assertions do not create a conflict with determinate statuses. The first version's assessment is intentionally conservative: if any supplied coverage record is not complete, the incomplete-coverage signal is raised. More granular source/scope matching is required before production use.

## Validation and invariants

1. Every assertion has a stable ID, medication display, source ID, source-local record ID, and valid temporal timestamps.
2. If `effectiveTo` is supplied, it must be later than `effectiveFrom`.
3. Every non-complete coverage record must carry at least one limitation.
4. The assessment is deterministic for a fixed evidence set and policy (`asOf`, `staleAfterMs`).
5. Source assertions are never deleted, rewritten, or collapsed by assessment.
6. A human decision references the assertions it reviewed and records who decided, when, and why.

## Deliberate limitations

- No terminology server or medication-code normalization is connected.
- No patient identity, EHR/HIS connector, persistence layer, tenant model, or live data is included.
- Coverage aggregation is conservative and not yet matched to individual source/scope/period requirements.
- The initial status classifier is a domain primitive, not a clinically validated algorithm.
- Schema validation is implemented as TypeScript runtime validators for the current small model; a formal schema/serialization contract remains a follow-up.

## Next slice

P2 will add a deterministic reconciliation service that groups assertions by medication concept, retains all input evidence, surfaces duplicate/contradictory/stale/partial evidence, and emits a proposed view without auto-resolving conflicts. Clinician review will be represented as a separate decision record.
