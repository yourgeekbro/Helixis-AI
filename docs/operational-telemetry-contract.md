# Privacy-minimized operational telemetry contract

## Purpose and separation of concerns

This contract defines a small, bounded vocabulary for future operational monitoring of claim-proof read orchestration. It is diagnostic instrumentation only. It does not authorize access, establish clinical evidence, replace the append-only clinical audit record, or satisfy institutional security-audit requirements.

Operational telemetry is explicitly separate from:
- tenant-scoped clinical access audit records;
- pre-membership security-audit events; and
- application logs, traces, exception reporting, and request correlation systems.

Those channels require their own institution-approved classification, access, retention, and delivery decisions.

## Event shape and cardinality

The new operational-telemetry module permits only:
- fixed operations: CLAIM_PROOF_READ_ONE, CLAIM_PROOF_READ_LIST, PRE_MEMBERSHIP_REJECTION;
- fixed outcomes: SUCCESS, DENIED, INVALID_REQUEST, UNAVAILABLE;
- for UNAVAILABLE only, one fixed dependency and one fixed failure code;
- a canonical event timestamp; and
- an optional integer duration from 0 to 120,000 milliseconds.

The factory validates the exact runtime property allow-list, rejects non-plain objects, validates all enum values, and freezes the resulting event. The schema intentionally has no request ID, trace ID, tenant ID, subject reference, patient identifier, proof/claim/assertion identifier, actor identity, token, cursor, query text, clinical payload, arbitrary labels, or exception message.

Only the fixed enums are suitable as metric labels. Timestamps and durations are measurements, not labels. Implementations must not enrich events with dynamic dimensions or derive labels from route parameters, identifiers, error strings, URLs, or user input.

## Delivery and failure semantics

The OperationalTelemetrySink emit method is synchronous and must perform only a bounded, non-blocking enqueue into a local queue. It returns:
- ACCEPTED when the bounded queue accepted the event;
- DROPPED when capacity is unavailable.

It must not synchronously call a network service, block a request on exporter latency, or claim durable delivery. A separate exporter may drain the queue under institution-approved controls. Queue bounds, sampling, backpressure, shutdown behavior, exporter authentication, destination, retention, and access controls remain deployment decisions.

tryEmitOperationalTelemetry isolates sink exceptions and returns FAILED; it does not expose exception detail. Operational telemetry is non-authoritative: a telemetry enqueue failure must not change authorization, clinical audit, or clinical response decisions. In particular, telemetry failure must never be used to bypass a required durable clinical audit acknowledgement. Conversely, telemetry acceptance is never evidence that a clinical audit event was durably stored.

## Tests and limitations

The accompanying test suite covers fixed vocabularies, exact runtime keys, minimization, duration bounds, immutable events, unavailable dependency fields, and accepted/dropped/failed enqueue outcomes.

This is a schema and local sink boundary only. It does not implement a queue, exporter, network call, metrics backend, dashboards, alerting, sampling policy, protected telemetry store, retention, or operational monitoring. It does not add telemetry calls to the route orchestrator and does not register an HTTP route.

No live patient data, EHR/HIS integration, chart writes, or autonomous clinical decisions are introduced.
