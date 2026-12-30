# P85 — bounded OIDC DNS resolution

The P84 OIDC HTTPS transport validates every DNS answer and pins a validated address into the TLS connection. P85 bounds the DNS lookup phase itself: hostname resolution has a three-second deadline, separate from and within the existing eight-second OIDC request budget.

A DNS timeout fails closed with `OIDC_DNS_RESOLUTION_TIMEOUT`; it never falls back to an unchecked resolver or an unpinned fetch. Literal IP endpoints continue through the same public-unicast validation without a DNS lookup.

This is application-level protection only. Institutional deployments must still apply outbound firewall/egress restrictions and monitor DNS infrastructure. Tests use an injected resolver and synthetic addresses; they do not contact a live identity provider or institutional network.
