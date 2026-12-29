# Narrative assertion semantic validation and structured reconciliation

**Milestone:** P37 continuation / P38 engineering slice  
**Scope:** deterministic domain contracts and synthetic tests only.

## Cross-field semantic validation

Additional checks reject unknown attribution carrying actor metadata, unknown polarity paired with known certainty, family-history concepts without a family-member experiencer, and known point/interval times with unknown precision. Blank optional metadata is also rejected. These checks assess internal consistency only; they do not infer meaning from wording or establish clinical truth.

## Deterministic reconciliation

\`reconcileNarrativeWithStructured\` compares narrative assertions with an explicit normalized structured assertion contract. Records are grouped by subject, experiencer and exact concept identity: case-sensitive coding-system identifier plus exact code, or exact normalized display plus domain when uncoded.

Results are \`AGREEMENT\`, \`CONFLICTED\`, \`NARRATIVE_ONLY\`, \`STRUCTURED_ONLY\` or \`INCOMPARABLE\`. The result preserves both original input arrays and all assertion IDs. It never edits, deletes, ranks or chooses a winner. Unknown time/dimensions and non-overlapping effective times prevent a positive agreement; non-overlap is not treated as contradiction. Point timestamps are expanded to their declared YEAR, MONTH or DAY granularity before overlap checks; INSTANT remains exact. Polarity/certainty disagreements on otherwise identity-matched, temporally overlapping assertions are exposed as conflict.

There is no fuzzy text matching, terminology expansion, identity inference, coding-system crosswalk or source precedence. Duplicate source assertions remain distinct.

## Limitations

This is not NLP/LLM extraction, document ingestion, FHIR/HL7 mapping, clinical truth evaluation, persistence, clinician review, API or UI. It does not calculate coverage, source authority or medication lifecycle state. Fixtures are synthetic only. No live patient data, EHR/HIS integration, chart writes, autonomous clinical decisions or clinical endpoint are enabled.
