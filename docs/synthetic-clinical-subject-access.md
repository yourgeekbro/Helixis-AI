# Synthetic clinical subject-access boundary

## Scope

The authenticated clinical workspace uses existing organization membership, facility scope and clinical permissions, then requires a separate, live, explicitly provisioned synthetic case grant. It does not resolve real patients, read stored clinical evidence, or allow review writes. The public demonstration remains independently available.

Migration `0037_synthetic_clinical_subject_access.sql` adds two tenant-RLS tables. Subject references must be `synthetic-` followed by a lowercase UUID. The case code is constrained to the fabricated medication reconciliation fixture; no name, MRN, date of birth, external identifier, free-text source, or clinical record is accepted by this schema. No case or grant is created automatically.

The grant binds a tenant, exact subject reference, facility and membership. Foreign keys enforce facility/subject/membership scope. Removing a membership's facility assignment deletes dependent synthetic grants; reassigning the facility does not restore them. Grants are limited to 30 days, may be revoked, and only currently valid grants on active subjects are considered. Organization, member, facility, and role status must also remain active. The application has no synthetic grant-creation or modification route.

## Authorization

The actual request's verified web session and cookie are supplied by the server. The application first runs the modern organization/facility patient-context authorization service. The read-only adapter then rechecks the exact session reference and cookie digest, issuer/subject, membership, current facility, active roles, required patient-context permission, and explicit subject grant in a single tenant-scoped SQL statement. Session revocation/expiry, grant revocation/expiry, retirement, tenant/facility/identity mismatch or missing permissions return no case. The runtime role is trusted server infrastructure and already has auth-table access; the query is not a defense against a compromised runtime role. No ordinary global directory or new SECURITY DEFINER path is added.

Case listings are bounded to 101 rows (display 100 and indicate truncation). The selected reference must resolve to exactly one authorized case. Clinical evidence-read permission is independently rechecked in the database and application before rendering the fixture assessment. The existing deterministic engine runs server-side at a fixed historical fixture timestamp using the fabricated medication assertions and partial-coverage fixture. Both conflicting source assertions and coverage limitations remain visible; no prescribing decision or clinical validation is claimed. No live evidence repository or persistent review API is wired to this page. Existing claim-proof read service remains unexposed pending integration with the modern subject policy and audit design.

## Provisioning and release requirements

Migrate only an approved environment. A DBA must grant SELECT on the two new tables to the existing approved non-owner, non-superuser, NOBYPASSRLS auth runtime role in a disposable synthetic environment. PUBLIC has no table grants; no runtime INSERT/UPDATE/DELETE/TRUNCATE or ownership. A privileged synthetic fixture provisioner must explicitly create an active case and time-bounded grant for an existing active organization, facility and member with an applicable clinical role. No self-grant, implicit grant, live patient mapping or real evidence import. Record creation/revocation in the approved operational audit process; there is no automated provisioning UI or durable per-case grant audit log in this slice.

Before actual clinical data: institution-approved user-to-subject assignment policy, patient identity resolution, separately reviewed data access/transaction and clinical audit boundaries, operational telemetry, retention, security/clinical review and approved database roles. A successful synthetic case read never authorizes patient access.

## Tests

Synthetic unit tests verify the authorization ordering, separate evidence permission, malformed projection failures, and fixture conflict computation. PostgreSQL integration covers exact tenant, facility, membership, live session and subject binding, time-window/retired/revoked cases, role change, facility suspension and grant deletion on scope removal. Ordered migration verification checks both new forced-RLS relations and tenant policies.

## P96 directory

Search and filtering run locally on up to 100 assigned synthetic references in the chosen facility. The list query projects publication existence only with current evidence-read permission. Reviewers also see whether they have already submitted their own assessment. “To review” describes an outstanding assessment, not an MFA check or clinical priority. Every case, encounter and review action independently rechecks the relevant authorization.
