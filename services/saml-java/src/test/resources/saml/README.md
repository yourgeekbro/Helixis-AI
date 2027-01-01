# Synthetic SAML test fixtures

These files are synthetic test-only material. The IdP metadata is a fixed mock
fixture and is never fetched from a network endpoint. The corresponding RSA
private key exists only to create deterministic-shape test signatures and
must never be used for an institution, deployment, workload, or production IdP.

The certificate and private key are a matched test pair. CI exercises the SAML
protocol adapter against these fixtures and does not contact Keycloak, Microsoft
Entra ID, or any external identity provider.
