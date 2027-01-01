# P97: Versioned synthetic case catalogue (first slice)

The fixture-only V2 catalogue supplies 30 wholly fabricated, deterministic cases with independent expected reconciliation and evidence-bound proof outcomes. No actual patient records, real patient identities, clinical decisions, prescribing guidance, runtime provisioning, database migrations or grants are introduced. V1's fixed publication boundary remains unchanged.

| Scenario | Count |
| --- | ---: |
| Consistent evidence | 5 |
| Conflicting source statuses | 5 |
| Missing, incomplete or unavailable coverage | 5 |
| Stale assertions | 4 |
| Duplicate assertions | 3 |
| Medication changes over time | 4 |
| Multiple concurrent medication groups | 4 |

## Regression and limitations

Run `npm test` to compile the catalogue and check each expected state, proof status, preservation of source assertion identifiers and duplicate clusters. Each materialization uses deterministic timestamps, case-scoped source IDs and fresh objects. The expectations are authored independently rather than being generated from the code being tested.

The multi-medication cases deliberately use complete case coverage. Before accepting any multi-medication publication with heterogeneous coverage, implement and test source-, medication-, scope- and time-specific coverage assignment (P98); the current assessment accepts case-wide coverage. This catalogue does not resolve that correctness gap. Claims prove consistency with supplied records, not clinical truth or medication adherence.

## Next P97 slices

- Versioned catalogue-specific publication validation and migration of explicit synthetic case codes while preserving V1.
- Privileged, auditable provisioning of synthetic cases and scoped, expiring clinician grants, with no real-data import or self-grant.
- Database, authenticated browser and revocation regression tests with an isolated synthetic environment.

Use only fabricated data in ordinary CI and in the public repository. De-identified real-data evaluation is a separate release gate and requires a separately approved, isolated environment and compliance with dataset licenses.
