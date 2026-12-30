# Clinician review prototype — P5

**Status:** Local-only demonstration interaction  
**Scope:** Capture a structured human review decision against the synthetic medication evidence group  
**Non-goal:** Durable audit logging, authentication, or clinical workflow deployment.

## Interaction

In the synthetic Ahmed Khan / Metformin evidence panel, a demo reviewer can:
- choose ACCEPTED, REJECTED, or DEFERRED;
- enter a rationale;
- record a review decision referencing both displayed source assertions;
- see the reconciliation service update review coverage and show the latest decision.

The decision is created with a synthetic actor identity and a client timestamp. It is held only in React component state for the current browser session.

## Invariants demonstrated

- The review decision is a separate record; it does not mutate or delete source assertions.
- The reconciliation service validates the decision references.
- Review coverage can become REVIEWED while the evidence assessment remains CONFLICTED.
- Accepting a review outcome is not interpreted as proof that a medication is active or clinically appropriate.
- Reloading the page loses the local decision. This is not a durable audit record.

## Production requirements not implemented

Before this interaction can become a real clinician workflow, Helixis needs:
- authenticated identity and role resolution from an institutional identity provider;
- server-side authorization and tenant scoping;
- durable append-only decision storage with immutable audit metadata;
- concurrency control, idempotency, and decision supersession rules;
- retention, access logging, and institution-specific governance;
- human-factors and clinical safety review.

No client-supplied actor identity may be trusted for production audit records. The server must derive the actor from the authenticated session.
