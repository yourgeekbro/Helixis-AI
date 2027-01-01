# Synthetic SAML fixtures

`synthetic-idp-metadata.xml` is a network-free mock IdP metadata template.
The protocol test suite creates an ephemeral RSA key pair and self-signed
certificate with the JDK `keytool` utility under Maven's ignored `target/`
directory, then substitutes that certificate into the metadata template. No
private key is committed to the repository or retained as a deployment secret.

`synthetic-idp-signing-cert.pem` is a separate public-only synthetic
certificate used by the isolated key-provider negative tests. It has no
matching private key in the repository and is not used to sign protocol
messages.

These fixtures are synthetic and are not affiliated with a real hospital,
Keycloak deployment, Microsoft Entra tenant, or other identity provider.
