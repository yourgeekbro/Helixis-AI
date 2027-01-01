# Synthetic SAML fixtures

`synthetic-idp-metadata.xml` is a network-free mock IdP metadata template.
The test suite creates an ephemeral RSA key pair and self-signed certificate
with the JDK `keytool` utility under Maven's ignored `target/` directory,
then substitutes that certificate into the metadata template. No private key
is committed to the repository or retained as a production/deployment secret.

These fixtures are synthetic and are not affiliated with a real hospital,
Keycloak deployment, Microsoft Entra tenant, or other identity provider.
