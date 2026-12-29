# Narrative clinical assertion model

**Milestone:** P37  
**Status:** vendor-neutral domain contract and deterministic validation only  
**Data:** synthetic test fixtures only  
**Clinical boundary:** assertions represent source statements; they are not verified facts, diagnoses, recommendations or proof.

## Purpose

Represent what a narrative clinical source says while retaining the dimensions needed for later reconciliation:

- What concept/domain the statement concerns.
- Its wording and polarity (affirmed, negated or unknown).
- Its certainty/modality (certain, possible, conditional or unknown).
- Who the statement concerns (patient, family member, other or unknown).
- Who authored or reported it, when known.
- When the described clinical event applies, separately from when the note recorded it.
- An inspectable locator back to the exact source/document version and passage.
- How the assertion was extracted, with confidence explicitly limited to extraction metadata.

## Contract

Implemented in `lib/domain/clinical/narrative-assertion.ts`.

| Dimension | Representation | Important invariant |
|---|---|---|
| Concept | Optional coding system + code, display, clinical domain | System and code appear together; no forced coding |
| Polarity | AFFIRMED / NEGATED / UNKNOWN | Negation is not represented by deleting an assertion |
| Certainty | CERTAIN / POSSIBLE / CONDITIONAL / UNKNOWN | Uncertainty is not collapsed into polarity |
| Experiencer | PATIENT / FAMILY_MEMBER / OTHER / UNKNOWN | Family history is not attributed to the patient |
| Attribution | Authored/reported/quoted/unknown + optional actor metadata | Patient-reported statements remain distinguishable |
| Effective time | Point, interval or explicitly unknown, with precision | Unknown/ambiguous time is preserved |
| Recorded time | Source record/publication time | Never substituted for clinical effective time |
| Evidence | Opaque source/version and stable page/line/character/section locator | Evidence must remain inspectable; source locator is not a generated citation |
| Extraction | Method, extractor identity/version and optional 0–1 confidence | Confidence is not clinical certainty or proof |

The validator is deterministic and returns issue codes without repairing input. The assertion helper throws on invalid input and otherwise returns the same object.

## Deliberate boundaries

- No LLM, NLP library, prompt, model provider or extraction pipeline is included.
- No narrative document ingestion, OCR, source connector, FHIR adapter or live patient data is included.
- No patient identity resolution, persistence schema, HTTP route or UI is included.
- No reconciliation algorithm chooses a winning assertion in this milestone.
- No source text is persisted by this contract. The optional excerpt is a locator aid in the in-memory domain representation; storage and privacy policy need separate review.
- Extraction confidence never upgrades an assertion to verified, supported or clinically true.
- An unknown date, author, experiencer or concept mapping remains unknown; validators do not infer missing values.
- Conflicting assertions must be retained as separate records for later deterministic reconciliation.

## Required adversarial cases

The test suite covers negation and uncertainty as separate dimensions, patient-reported attribution, unknown effective time, incomplete concept coding, malformed intervals, invalid source locations, invalid extraction confidence, missing source/time metadata and the distinction between extraction confidence and clinical certainty.

Further reconciliation work must add copied-forward notes, historical-versus-current statements, conditional plans, hypothetical statements, family-member experiencers, ambiguous attribution, duplicate passages and conflicting effective dates.

## Relationship to the existing medication model

The existing medication assertion and evidence-proof model remains unchanged. P37 introduces a general narrative assertion contract alongside it; it does not silently reinterpret medication records or retrofit narrative data into the existing PostgreSQL medication tables. A later milestone must define explicit mapping and provenance-preserving reconciliation between narrative and structured assertions.

## Safety and release constraints

This milestone is a software domain contract, not clinical validation. It must not be used to process live clinical documents until institutional authorization, data governance, source permissions, identity/access controls, secure infrastructure, retention, audit and clinical-governance requirements are implemented and approved. No live clinical endpoint, EHR/HIS connection, chart write or autonomous clinical decision is enabled.
