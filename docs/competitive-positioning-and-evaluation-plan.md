# Helixis competitive positioning and clinical evaluation plan

**Status:** strategy and engineering alignment; not evidence of competitive superiority or clinical effectiveness  
**Source basis:** user-provided document, “Helixis competitive deep dive” (2026-12-29)  
**Product wedge:** consultant encounter preparation for complex General Medicine OPD patients  
**Safety boundary:** synthetic data only until institutional authorization, infrastructure and release gates are satisfied

## 1. Executive decision

Helixis should not position itself as a generic AI chart summarizer, a first-of-its-kind patient context graph, or a replacement for an HIS/EHR. The supplied research describes established or emerging capabilities across Clinia, Regard, Abridge, Epic, Oracle Health, Stanford ChatEHR and Mayo Inpatient Insights. These claims are useful strategic inputs but have not been independently verified in this engineering milestone.

The product hypothesis to test is narrower:

> Helixis helps clinicians prepare for complex encounters by reconciling longitudinal clinical assertions across fragmented sources, making changes, conflicts, uncertainty and missing evidence visible, and linking material findings to inspectable source evidence.

This is a hypothesis, not a demonstrated advantage. Defensibility must be earned through clinician-adjudicated performance in difficult records and successful workflow adoption.

## 2. Competitive implications

The supplied research indicates that the following are not sufficient differentiation on their own:

- Patient context graphs and timelines.
- FHIR/API connectivity or heterogeneous data ingestion.
- Clinical terminology normalization and deduplication.
- Generic summaries, RAG or LLM-based synthesis.
- Source provenance and citations.
- General conflict detection.
- On-premises or bring-your-own-cloud deployment.

These remain necessary engineering capabilities where relevant, but should not be marketed as a unique moat.

The research identifies several areas worth direct investigation:

1. Narrative-to-structured clinical state reconciliation.
2. Specialty- and task-specific context, governed by clinicians.
3. Robustness on incomplete, inconsistent, copied-forward and heterogeneous records.
4. Cross-system context in environments where existing products or EHR-native tools do not adequately serve the workflow.

Do not infer that a competitor lacks a capability merely because it is not described in the supplied material. Product access, technical documentation and independent evaluations are required before making comparative claims.

## 3. Product principles

### 3.1 Preserve assertions, not just a selected answer

A source assertion must retain its source, author/organization when available, recorded time, clinical effective time, status, and uncertainty. Contradictory assertions must remain inspectable. A downstream summary must not silently choose one assertion as truth.

### 3.2 Separate source facts, extracted assertions and derived state

The system should distinguish:
- Original source material and source metadata.
- Assertions extracted from narrative or structured records.
- Deterministic reconciliation results.
- Evidence-bound claims and proof status.
- Clinician review decisions.

A narrative sentence is not automatically a verified clinical fact. Extraction confidence or model output must not be presented as proof. Derived state must retain links to the assertions and source locations that support or contradict it.

### 3.3 Time and coverage are first-class

Represent at least:
- When a source recorded an assertion.
- When the assertion is stated to be clinically effective.
- Whether its validity is open-ended, bounded, unknown or disputed.
- Which source systems and time ranges were actually queried.
- Whether source coverage is complete, partial, unavailable or unknown.

Absence from an incomplete query must never be presented as evidence that a condition, medication or event is absent.

### 3.4 Specialty relevance is clinician-governed

Do not let an LLM invent specialty-specific rules. A specialty/task profile must be versioned, reviewable and approved by the appropriate clinical governance process. It may rank or organize evidence, but must not suppress safety-relevant conflicts or hide the complete evidence trail.

### 3.5 Clinician review does not rewrite evidence

Review decisions are separate append-only records. Acceptance, rejection or deferral must not mutate source assertions, erase conflicts, or convert unsupported claims into proven facts.

## 4. Initial workflow: consultant encounter preparation

The initial target remains a pre-encounter brief for a complex General Medicine OPD patient. The prototype should organize, not independently diagnose or recommend treatment.

Proposed sections:

1. Relevant history and prior encounters, with dates and source coverage.
2. Diagnoses and clinical problems, clearly separating historical, current, disputed and uncertain assertions.
3. Medication history and unresolved discrepancies.
4. Relevant investigation results and longitudinal trends, with units, dates and source references.
5. Significant events and documented changes.
6. Missing, conflicting, stale or unavailable information.
7. Evidence inspection for each material assertion.
8. Clinician review and correction, stored separately from source evidence.

The brief must not imply that every source has been searched unless the system can prove the source coverage.

## 5. Engineering roadmap implications

| Priority | Capability | Engineering direction | Evidence required before claiming delivery |
|---|---|---|---|
| P37 | Narrative clinical assertion contract | Define typed assertions, source location, temporality, negation, experiencer, attribution, uncertainty and extraction provenance | Deterministic schema/validation tests; no unsupported inference |
| P38 | Narrative-to-structured reconciliation | Link extracted assertions to structured concepts and existing state without overwriting source assertions | Adversarial conflict and temporal tests; evidence-linked outcomes |
| P39 | Specialty-aware context profiles | Add versioned task profiles and deterministic inclusion/ranking contracts | Clinical governance approval and clinician-adjudicated relevance |
| P40 | Consultant encounter brief composition | Compose a concise brief from approved evidence/proof outputs | Claim-level evidence coverage and omission tests |
| P41 | Evaluation harness | Run clinician-adjudicated benchmark and compare against current workflow | Pre-registered protocol, independent adjudication and reproducible metrics |
| P42 | Heterogeneous source readiness | Define ingestion adapters and source-specific coverage/error semantics | Institution-approved test sources, data mapping and operational evidence |
| P43 | Controlled pilot decision | Evaluate narrow, read-only workflow against institutional release gates | Written institutional approval and all mandatory gates passed |

This is a proposed sequence, not authorization to connect to live sources or expose a clinical endpoint. P37–P43 should be re-sequenced only with documented engineering and institutional dependencies.

## 6. P37 bounded design target

P37 should establish a vendor-neutral, testable narrative assertion model before adding a model provider or live document ingestion.

Candidate assertion fields:
- `assertionId`, `subjectRef` (opaque, scoped), `concept` and `displayText`.
- `polarity` / negation and assertion modality (affirmed, negated, possible, conditional, unknown).
- `experiencer` (patient, family member, other, unknown).
- `attribution` (author/source actor when known).
- `effectiveTime` and `recordedTime`, each with precision and timezone semantics.
- `sourceId`, document/section/line or page locator, and source version/digest reference.
- `extractionMethod`, extractor version, and confidence as extraction metadata only.
- `reviewState` kept separate from the source assertion.

P37 should explicitly test:
- “Medication stopped” versus “patient reports stopping” versus “consider stopping”.
- Negation and uncertainty in narrative text.
- Historical statements copied into later notes.
- Conflicting effective dates and recorded dates.
- A note that describes an event without confirming its current status.
- Missing author, missing date, and incomplete source coverage.
- Repeated/copy-forward text and duplicate assertions.
- Assertions that cannot be safely mapped to a structured concept.

No extraction output should be labeled clinically verified solely because a model produced it. The design must permit abstention and preserve the original narrative reference.

## 7. Evaluation protocol

### 7.1 Dataset construction

Create difficult cases before optimizing the system. For any eventual real-world evaluation, the institution must authorize the data, purpose, environment, access, retention and clinical governance. Until then, use synthetic or properly approved test data only.

Each case should have:
- A source inventory and explicit coverage statement.
- A clinician-adjudicated reference set of relevant assertions and events.
- Expected temporal relationships and known conflicts.
- Safety-critical facts and safety-critical omissions.
- A specialty/task definition.
- Adjudication notes for ambiguous or insufficient evidence.

The reference answer must be established before evaluating Helixis outputs to reduce circular evaluation.

### 7.2 Metrics

| Dimension | Suggested measurement |
|---|---|
| Context completeness | Relevant adjudicated facts recovered / all relevant adjudicated facts |
| Clinical correctness | Supported generated assertions / all generated assertions |
| Evidence traceability | Material assertions with inspectable supporting source locators / all material assertions |
| Temporal correctness | Correctly ordered and time-qualified events / adjudicated events |
| Conflict detection | Conflicts correctly detected and represented / adjudicated conflicts |
| Medication reconciliation | Exactness across ingredient, product, strength, form, route, dose, frequency and lifecycle status |
| Specialty relevance | Clinician-rated relevance and critical-fact coverage, with noise tracked separately |
| Review efficiency | Clinician time to reconstruct the case with and without the brief |
| Safety | Unsupported assertions, critical omissions, false resolution of conflicts and inappropriate certainty |
| Operational feasibility | Source connection success, latency, failure modes, mapping effort and maintenance burden |

Report denominators, confidence intervals, missingness and subgroup performance. Do not collapse safety-critical false positives and false negatives into one accuracy score.

### 7.3 Adversarial case classes

Include:
- Diagnosis recorded differently by separate departments.
- Medication stopped in one encounter but active elsewhere.
- Historical diagnosis presented as current in a copied-forward note.
- Conflicting investigation dates or units.
- Important finding documented only in narrative text.
- Scanned or low-quality external report.
- Missing source data and partial query coverage.
- Several events whose order changes interpretation.
- Duplicate and copied-forward clinical notes.
- Unclear attribution or patient-reported information.
- Negated, hypothetical and conditional statements.

### 7.4 Comparison discipline

Compare against the actual baseline workflow and, where permitted, available alternatives. Record product version, configuration, source coverage, prompt/profile, human review effort and adjudication method. Do not compare a fully curated Helixis input with a competitor or baseline that received less source data.

## 8. Claims and messaging controls

Permitted at this stage:
- “Designed to preserve conflicting clinical assertions and expose their evidence.”
- “A prototype for evidence-linked medication reconciliation using synthetic data.”
- “We are evaluating whether our approach improves completeness, temporal correctness and conflict detection.”

Not yet supported:
- “More accurate than Clinia/Regard/Abridge/Epic/Oracle.”
- “The first clinical context engine.”
- “Understands the complete patient history.”
- “Clinically validated,” “reduces errors,” “saves clinicians time,” or “improves outcomes.”
- “Production-ready,” “compliant,” or “safe for live patient care.”

Any future comparative claim requires current, independently reviewable evidence and legal/clinical-governance review.

## 9. Relationship to current implementation

The repository already has a synthetic-data medication reconciliation and evidence-proof foundation, read-only proof retrieval contracts, authorization/audit contracts and institutional governance foundations. These are useful building blocks.

The following are not yet established as implemented capabilities:
- General narrative assertion extraction.
- Robust narrative-to-structured reconciliation across clinical domains.
- Clinician-approved specialty profiles.
- A complete consultant encounter brief.
- Heterogeneous live source ingestion or cross-hospital identity matching.
- Clinician-adjudicated comparative performance.
- Production institutional infrastructure or a live clinical endpoint.

The current architecture should be extended incrementally rather than relabeled as already delivering these capabilities.

## 10. Decision gates

Before any live clinical source is connected:
1. A pilot institution and sponsor are named.
2. Institutional IAM, infrastructure, database, security, privacy, records-management and clinical-governance owners are accountable.
3. Data purpose, legal basis, source permissions, environment and retention are approved.
4. Identity, membership, subject authorization and key custody are implemented and tested.
5. Durable audit, independent checkpoints, telemetry and incident response are operational.
6. Deployment, backup, recovery, security and clinical governance gates are evidenced.
7. The institution formally approves the narrow read-only pilot scope.

Until then, the system remains synthetic-data only and no live clinical endpoint is exposed.

## 11. Open questions

- Which institution and specialty will sponsor the first pilot?
- Which source systems and document types are in scope for that institution?
- Which clinical governance group will define and approve relevance profiles?
- Who will adjudicate benchmark cases, and how will disagreement be resolved?
- Which patient identity matching authority is approved across source systems?
- What are the institution-approved performance thresholds and unacceptable failure modes?

These questions require institutional decisions; engineering must not invent their answers.
