# P97.2: Versioned synthetic evidence snapshot contract

This slice builds and verifies the exact immutable publication for each of the 30 fabricated V2 catalogue cases. A trusted independently selected case code (`MEDICATION_CATALOGUE_V2:CAT-01` through `CAT-30`) binds the snapshot to its version and case. It retains deduplicated source metadata, every source assertion, coverage, and separate claim/proof pairs per medication group.

The builder checks expected reconciliation, duplicate clustering and proof outcomes before producing a snapshot. The validator compares all snapshot content against that specific fixture, independent of JSONB object-key ordering; it rejects unknown case codes, cross-case substitution, changes to provenance or coverage, missing claims and tampered proofs. It reconstructs the typed verified value rather than returning an untrusted cast. Claim proofs represent support by the supplied sources, not clinical truth. The golden snapshot digest regression locks V2 content, including proof explanations; any change to the engine or catalogue that alters those snapshots requires explicit version compatibility/migration instead of silently updating the digest.

This module is not connected to the production or synthetic runtime publication path yet. V1 remains unchanged. No data migration, database provisioning, new authorization grants, real patient data, or automatic ingestion is introduced.

## Verification and remaining work

- `npm test` covers every catalogue case, version/identity binding, immutable snapshot integrity, altered data, JSONB ordering, and per-medication proof isolation.
- The actual persisted V2 contract requires a reviewed migration, subject case-code constraint and operator-only provisioner transaction. Keep the web role read-only, separately validate every database read, then extend authorized case/encounter/review rendering to handle multiple claim proofs.
- Correct coverage scoping (P98) before enabling mixed-coverage multi-medication cases. No clinical validation is claimed.
