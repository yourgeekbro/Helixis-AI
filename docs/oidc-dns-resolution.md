# P85 — bounded OIDC DNS resolution

The P84 OIDC HTTPS transport validates every DNS answer and pins a validated address into the TLS connection. P85 bounds the DNS lookup phase itself: hostname resolution has a three-second deadline, separate from and within the existing eight-second OIDC request budget.

A DNS timeout fails closed with `OIDC_DNS_RESOLUTION_TIMEOUT`; it never falls back to an unchecked resolver or an unpinned fetch. Literal IP endpoints continue through the same public-unicast validation without a DNS lookup.

This is application-level protection only. Institutional deployments must still apply outbound firewall/egress restrictions and monitor DNS infrastructure. Tests use an injected resolver and synthetic addresses; they do not contact a live identity provider or institutional network.


## P86 — absolute OIDC request deadline

P86 makes the existing eight-second OIDC HTTP limit an end-to-end wall-clock deadline. The deadline starts before DNS resolution; DNS receives at most three seconds and never more than the remaining request budget. HTTPS connection, response headers and the complete response body share the time left after DNS. Expiry destroys the active request and fails closed with `OIDC_REQUEST_TIMEOUT`.

The socket inactivity timeout remains as an additional guard. This prevents slow DNS plus a fresh eight-second socket timeout, or a slow-drip response, from extending the total application wait beyond the configured deadline.


## P87 — adversarial transport test coverage

The transport integration tests instantiate the same bounded-fetch implementation used by OIDC discovery, token and JWKS requests. Tests inject a deterministic DNS resolver and event-driven HTTPS request/response doubles; production defaults remain the Node DNS resolver and HTTPS client.

Coverage includes DNS time consuming the shared absolute deadline, DNS failure before an outbound request, slow-drip response expiry, normal response completion and caller abort. These tests validate application transport behavior without contacting a real IdP or institutional network. They do not replace institution-managed egress controls, IdP interoperability testing or DBM-007 operational recovery rehearsal.
