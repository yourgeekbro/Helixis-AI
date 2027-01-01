"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");

const root = process.env.HELIXIS_SAML_CROSS_COMPONENT_REPO_ROOT;
if (!root) throw new Error("HELIXIS_SAML_CROSS_COMPONENT_REPO_ROOT is required");
const protocol = require(path.join(
  root,
  ".test-dist",
  "lib",
  "server",
  "auth",
  "saml-protocol-service-client.js",
));

const tenantId = process.env.HELIXIS_SAML_TEST_TENANT;
const providerId = process.env.HELIXIS_SAML_TEST_PROVIDER;
const correlation = process.env.HELIXIS_SAML_TEST_CORRELATION;
const wrongCorrelation = "D".repeat(43);

async function main() {
  const mode = process.argv[2];
  if (!tenantId || !providerId || !correlation) {
    throw new Error("Cross-component SAML tenant/provider/correlation fixture is incomplete");
  }

  if (mode === "wrong-workload") {
    await assert.rejects(
      () => protocol.startSamlAuthentication({ tenantId, providerId, browserCorrelationValue: correlation }),
      protocol.SamlProtocolServiceError,
    );
    process.stdout.write(JSON.stringify({ rejected: true }));
    return;
  }

  if (mode === "start") {
    const started = await protocol.startSamlAuthentication({
      tenantId,
      providerId,
      browserCorrelationValue: correlation,
    });
    assert.equal(typeof started.redirectUri, "string");
    assert.match(started.requestId, /^_[A-Za-z0-9_-]{43}$/);
    assert.equal(Number.isSafeInteger(started.providerVersion), true);
    process.stdout.write(JSON.stringify(started));
    return;
  }

  if (mode === "complete") {
    const encodedForm = process.env.HELIXIS_SAML_TEST_FORM_BODY_BASE64;
    if (!encodedForm) throw new Error("Signed synthetic SAML POST body was not supplied");
    const rawFormBody = Buffer.from(encodedForm, "base64");
    const validated = await protocol.validateSamlResponse({
      tenantId,
      providerId,
      browserCorrelationValue: correlation,
      rawFormBody,
    });
    assert.match(validated.handoffCode, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(Number.isSafeInteger(validated.providerVersion), true);

    await assert.rejects(
      () => protocol.consumeSamlHandoff({
        tenantId,
        providerId,
        providerVersion: validated.providerVersion,
        handoffCode: validated.handoffCode,
        browserCorrelationValue: wrongCorrelation,
      }),
      protocol.SamlProtocolServiceError,
      "wrong browser correlation must not consume the one-time handoff",
    );

    const consumed = await protocol.consumeSamlHandoff({
      tenantId,
      providerId,
      providerVersion: validated.providerVersion,
      handoffCode: validated.handoffCode,
      browserCorrelationValue: correlation,
    });
    assert.equal(consumed.tenantId, tenantId);
    assert.equal(consumed.providerId, providerId);
    assert.equal(consumed.providerVersion, validated.providerVersion);
    assert.match(consumed.authnRequestId, /^_[A-Za-z0-9_-]{43}$/);
    assert.equal(typeof consumed.identityEnvelopeJson, "string");

    const identityEnvelope = JSON.parse(
      Buffer.from(consumed.identityEnvelopeJson, "base64").toString("utf8"),
    );
    assert.equal(identityEnvelope.tenantId, tenantId);
    assert.equal(identityEnvelope.providerId, providerId);
    assert.equal(identityEnvelope.providerVersion, validated.providerVersion);
    assert.deepEqual(Object.keys(identityEnvelope).sort(), [
      "acsUrl", "identity", "providerId", "providerVersion", "schemaVersion", "spEntityId", "tenantId",
    ]);
    assert.deepEqual(Object.keys(identityEnvelope.identity).sort(), [
      "authenticatedAt", "displayName", "expiresAt", "issuer", "subject",
    ]);
    process.stdout.write(JSON.stringify({
      validated,
      wrongBrowserConsumeRejected: true,
      consumed: {
        tenantId: consumed.tenantId,
        providerId: consumed.providerId,
        providerVersion: consumed.providerVersion,
        authnRequestId: consumed.authnRequestId,
        spEntityId: consumed.spEntityId,
        acsUrl: consumed.acsUrl,
      },
      identityEnvelope,
    }));
    return;
  }

  throw new Error("Unknown cross-component bridge mode");
}

main().catch((error) => {
  process.stderr.write(String(error && error.stack ? error.stack : error));
  process.exitCode = 1;
});
