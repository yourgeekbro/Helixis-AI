# Clinical evidence persistence foundation (P12)

## Purpose
A PostgreSQL schema foundation for medication source provenance, assertions, and coverage. It does not change reconciliation/proof services or connect to an EHR/HIS.

## Tables and relationships
- `helixis_evidence_sources`: tenant/subject-scoped source kind, display label, opaque source-record reference, organization label, and capture time.
- `helixis_medication_assertions`: medication concept/display, asserted status, effective interval, source-recorded time, and source reference.
- `helixis_evidence_coverage`: source, scope, covered period, query time, completeness, and explicit limitations.
Composite foreign keys bind assertions and coverage to a source in the same tenant and subject. Effective/coverage intervals must be positive. Non-complete coverage must include a limitation.

## Security and integrity
All tables enable and force RLS using transaction-local `helixis.tenant_id`. UPDATE/DELETE are blocked by append-only triggers. Runtime provisioning is separate and must grant SELECT/INSERT only to a non-owner role without BYPASSRLS. `subject_ref` and `source_record_ref` are opaque references, not names or MRNs; their mapping is not implemented.

No raw source text or document content is stored. Such content requires a separately reviewed encryption, key-management, retention, and access design.

## Limitations
No application repository/driver, patient registry, source connector, lifecycle-event persistence, proof persistence, review-to-evidence foreign key, or live data integration exists. This schema alone is not approved for production clinical data. Tests use synthetic rows and verify only the exercised PostgreSQL controls.
