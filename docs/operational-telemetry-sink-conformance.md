# Operational telemetry sink conformance

## Purpose

Provide a reusable test contract for a future implementation of `OperationalTelemetrySink` from `lib/server/clinical/operational-telemetry.ts`. The suite specifies the local queue boundary only. It does not select or implement a queue backend, telemetry exporter, or monitoring vendor.

## Required sink behavior

An implementation must satisfy all of the following:
- **Bounded capacity:** capacity is a positive, explicitly configured integer. Queue length never exceeds that bound.
- **Synchronous admission:** `emit(event)` returns `ACCEPTED` or `DROPPED` synchronously. It must not return a Promise/thenable or wait for network/exporter acknowledgement.
- **Drop-newest overflow:** when full, it returns `DROPPED` for the new event and preserves previously accepted events. It must not silently evict or overwrite queued events.
- **Caller-event immutability:** it must not mutate the event passed by the caller. The event schema produced by the P25 factory is already frozen and contains only bounded scalar fields.
- **No durability implication:** `ACCEPTED` means local queue admission only. It does not mean a downstream exporter or backend has durably stored the event.
- **No clinical authority:** telemetry is diagnostic only. Queue admission, loss, or exporter status must not change authorization, clinical-audit acknowledgement, or clinical response decisions.

## Reusable conformance tests

`tests/helpers/operational-telemetry-sink-contract.cjs` exports `runOperationalTelemetrySinkContract`. An adapter's test project can pass:
- its Node test function and assertion library;
- `createSink({ capacity })`, returning `{ sink, snapshot }`;
- `createEvent(index)`, returning a valid immutable event; and
- a positive test capacity.

The suite checks acceptance up to capacity, deterministic drop-newest behavior, queue bounds under repeated overflow, synchronous non-thenable results, and immutability of accepted and dropped caller events. `snapshot()` is a test-only inspection hook and must return a copy rather than a mutable reference to internal queue storage.

The repository test runs this suite against `tests/fixtures/in-memory-operational-telemetry-sink.cjs`, a synthetic FIFO fixture with a configurable capacity. That fixture exists only to validate the reusable assertions; it is not production implementation evidence.

## What this suite does not prove

A synchronous interface and deterministic unit tests do not prove real-world non-blocking latency under CPU pressure, garbage collection, contention, or process shutdown. Before an adapter is accepted, its owner must also provide backend-specific evidence for:
- load and saturation behavior at expected peak event rates;
- bounded memory use and queue high-water/drop metrics;
- exporter stalls, reconnect, retry, shutdown, and process restart behavior;
- concurrent producers and safe queue access; and
- destination authentication, transport protection, access control, retention, and incident response.

Any operational metrics used to describe queue state must themselves use fixed, low-cardinality dimensions. Do not attach patient, tenant, subject, actor, request, proof, claim, assertion, URL, query, cursor, or exception data to logs or metrics.

## Safety and scope

This adds only a reusable test harness, a synthetic in-memory fixture, tests, and documentation. No production queue, exporter, network call, monitoring backend, dashboard, alert, route integration, or clinical endpoint is added. No live patient data, EHR/HIS integration, chart writes, or autonomous clinical decisions are introduced.
