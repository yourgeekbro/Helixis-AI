# Pre-membership security-audit contract

## Purpose
Define a separate, institution-neutral event contract for rejected clinical-read attempts that occur before a trusted tenant membership exists. This channel is not the tenant-scoped clinical access audit repository and must not be implemented by writing untrusted tenant selectors into that repository.

## Event contract
- Type: `PRE_MEMBERSHIP_CLINICAL_ACCESS_REJECTED`, schema version 1.
- Action/outcome are fixed to `CLAIM_PROOF_READ` / `REJECTED`.
- Bounded reason codes distinguish identity unavailable, identity rejected, and tenant membership not established.
- Request correlation uses a server-generated request ID and server timestamp.
- A verified actor issuer/subject pair is optional and may be included only after cryptographic identity verification. Unauthenticated or unverified requests have no actor field.
- No tenant ID, requested subject reference, proof/claim/evidence identifier, query string, cursor, clinical payload, caller-provided metadata, or exception text is part of the schema.

## Sink contract and delivery
- `PreMembershipSecurityAuditSink.append` is an injected boundary for an institution-approved security-audit service.
- The promise must resolve only after durable acknowledgement; errors must remain observable. A caller must not silently downgrade an audit failure to success.
- The interface does not prescribe a vendor, storage system, WORM/SIEM export, retention period, encryption/key management, access policy, or alerting. Those are institutional decisions.
- Do not connect this interface to the tenant clinical audit table. Do not create a second database table until the institution selects ownership, data classification, retention, access, and operational policy.

## Integration ordering (future work)
1. Generate a request ID and server timestamp.
2. Resolve identity through the institution-approved adapter.
3. If no verified identity exists, create an event with `IDENTITY_UNAVAILABLE` or `IDENTITY_REJECTED`, with no actor.
4. If identity is verified but active tenant membership cannot be established, create `TENANT_MEMBERSHIP_NOT_ESTABLISHED`; include only the verified issuer/subject pair.
5. Await acknowledgement from the approved security-audit sink before completing the rejection response. If the sink fails, return a generic unavailable response and emit protected operational telemetry through a separately approved channel; never return clinical content.
6. Do not include request-supplied tenant or subject selectors in the event.

## Explicit non-goals and release gates
- This change defines types and validation only. It does not implement a sink, network call, database migration, route integration, identity provider, membership resolver, telemetry exporter, or retry queue.
- The current route orchestrator is not registered as a Next.js route.
- Before integration, the institution must approve the sink, retention, access controls, incident response, availability/SLO, retry/idempotency semantics, and failure policy.
- No live clinical data, EHR/HIS integration, chart writes, or autonomous clinical decisions are introduced.
