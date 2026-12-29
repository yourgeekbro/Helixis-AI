# P44 — Trusted sandbox runner and signed execution attestations

**Status:** Ed25519 attestation verification contract and nonce-store interface  
**Runtime status:** No sandbox runner or trusted infrastructure is deployed.

## Trust model

P43 evaluates a report but cannot establish who produced it. P44 adds a verifier that accepts a runner statement only when it is signed by an active, explicitly trusted Ed25519 key and bound to the exact execution, artifact, audience and evidence digest.

A trust-key record binds issuer and key ID to runner identities, allowed audiences, a validity window, public key and revocation status. Key rotation is represented by adding a new key ID while retaining older non-revoked keys only for their intended verification period. Revocation must take effect through an authoritative, promptly refreshed trust registry.

## Signed payload

The versioned payload includes issuer, runner ID, key ID, audience, execution ID, artifact digest, SHA-256 digest of the canonical evidence JSON, isolation profile, data classification, unique nonce and issued/expiry timestamps. The signature is Ed25519 over deterministic key-sorted JSON. The verifier recomputes the evidence digest and checks all scope and time bindings before signature acceptance.

The verifier then atomically consumes the nonce through `SandboxAttestationNonceStore`. The store must guarantee uniqueness for (issuer, key ID, nonce) across processes and restarts. Store outage or replay fails closed. The current repository contains only the interface; no durable nonce implementation is supplied.

## Security boundaries

- Public keys are trust anchors and must be provisioned out-of-band by institutional/platform security. A caller-supplied key is never trusted.
- Trust registry freshness, administrative key rotation/revocation, signed trust-list distribution, clock synchronization and nonce-store durability are deployment responsibilities.
- An attestation proves that a trusted key signed a statement. It does not prove the runner actually enforced isolation, that the host was uncompromised, or that the reported observations are true.
- The verifier does not execute connector artifacts, download images, retrieve credentials or create network connections.
- Passing attestation verification is separate from P43 behavioral conformance and P39–P42 publisher/institution authorization, receipt and import validation.
- Nonce storage must be durable and atomic; the supplied interface and in-memory tests do not meet that operational requirement.

## Future infrastructure acceptance gates

A real runner requires ephemeral isolated compute, immutable artifact acquisition and digest verification, deny-by-default network policy, no inbound listener, bounded CPU/memory/time/disk, secret brokering, synthetic fixtures, signed runner identity, tamper-evident evidence custody, trusted key distribution/revocation, durable nonce consumption, independent security testing and incident response.

No production sandbox, third-party code execution, hospital connection, patient data, EHR/HIS access, chart writes or autonomous clinical decision is enabled by P44.
