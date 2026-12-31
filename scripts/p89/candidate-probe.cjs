"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function read(root, relative) {
  return fs.readFileSync(path.join(root, relative), "utf8");
}

function matches(text, expression) {
  return Array.from(text.matchAll(expression), (match) => match[1]);
}

async function parseWith(xmlParser, input) {
  try {
    const doc = await xmlParser(input);
    return {
      accepted: true,
      hasDoctype: Boolean(doc.doctype),
      documentTypeNode: Array.from(doc.childNodes || []).some((node) => node.nodeType === 10),
    };
  } catch (error) {
    return { accepted: false, error: String(error && error.message ? error.message : error) };
  }
}

function outcome(promise) {
  return promise.then(
    () => "accepted",
    (error) => String(error && error.message ? error.message : error),
  );
}

async function exerciseRequestRace(SAML, signXml, root, atomicConsume) {
  const requestId = atomicConsume ? "_p89_atomic_request" : "_p89_non_atomic_request";
  const callbackUrl = "http://localhost/saml/consume";
  const items = new Map();
  let waitingReaders = 0;
  let releaseGate;
  let gate = new Promise((resolve) => {
    releaseGate = resolve;
  });

  const cacheProvider = {
    async saveAsync(key, value) {
      items.set(key, value);
      return { value, createdAt: Date.now() };
    },
    async getAsync(key) {
      const snapshot = items.has(key) ? items.get(key) : null;
      if (!atomicConsume && key === requestId) {
        const currentGate = gate;
        waitingReaders += 1;
        if (waitingReaders === 2) {
          const release = releaseGate;
          waitingReaders = 0;
          gate = new Promise((resolve) => {
            releaseGate = resolve;
          });
          release();
        }
        let timer;
        try {
          await Promise.race([
            currentGate,
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error("request-cache race barrier timed out")), 7000);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      }
      return snapshot;
    },
    async removeAsync(key) {
      if (key == null) return null;
      const existed = items.has(key);
      items.delete(key);
      return existed ? key : null;
    },
    async saveIfAbsentAsync(key, value) {
      if (items.has(key)) return false;
      items.set(key, value);
      return true;
    },
  };

  if (atomicConsume) {
    cacheProvider.consumeAsync = async (key) => {
      const value = items.has(key) ? items.get(key) : null;
      items.delete(key);
      return value;
    };
  }

  const privateKey = read(root, "test/static/key.pem");
  const idpCert = read(root, "test/static/cert.pem");
  const signElement = (xml, localName) => {
    const xpath = "//*[local-name(.)='" + localName + "']";
    return signXml(
      xml,
      xpath,
      { reference: xpath, action: "prepend" },
      { privateKey, signatureAlgorithm: "sha256", digestAlgorithm: "sha256" },
    );
  };

  const now = new Date();
  const issueInstant = now.toISOString();
  const notBefore = new Date(now.getTime() - 60000).toISOString();
  const notOnOrAfter = new Date(now.getTime() + 300000).toISOString();

  function response(assertionId, responseId) {
    const assertion =
      '<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="' +
      assertionId +
      '" Version="2.0" IssueInstant="' +
      issueInstant +
      '">' +
      "<saml:Issuer>idp</saml:Issuer>" +
      "<saml:Subject><saml:NameID>probe-user</saml:NameID>" +
      '<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">' +
      '<saml:SubjectConfirmationData InResponseTo="' +
      requestId +
      '" NotOnOrAfter="' +
      notOnOrAfter +
      '" Recipient="' +
      callbackUrl +
      '"/>' +
      "</saml:SubjectConfirmation></saml:Subject>" +
      '<saml:Conditions NotBefore="' +
      notBefore +
      '" NotOnOrAfter="' +
      notOnOrAfter +
      '"><saml:AudienceRestriction><saml:Audience>sp-entity</saml:Audience></saml:AudienceRestriction></saml:Conditions>' +
      '<saml:AuthnStatement AuthnInstant="' +
      issueInstant +
      '"/></saml:Assertion>';

    const signedAssertion = signElement(assertion, "Assertion");
    const responseXml =
      '<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="' +
      responseId +
      '" InResponseTo="' +
      requestId +
      '" Version="2.0" IssueInstant="' +
      issueInstant +
      '" Destination="' +
      callbackUrl +
      '">' +
      "<saml:Issuer>idp</saml:Issuer>" +
      '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>' +
      signedAssertion +
      "</samlp:Response>";
    return signElement(responseXml, "Response");
  }

  const saml = new SAML({
    callbackUrl,
    entryPoint: "https://idp.example.test/sso",
    idpCert,
    issuer: "sp-entity",
    idpIssuer: "idp",
    audience: "sp-entity",
    validateInResponseTo: "always",
    rejectReplayedAssertions: true,
    wantAuthnResponseSigned: true,
    wantAssertionsSigned: true,
    maxAssertionAgeMs: 300000,
    acceptedClockSkewMs: 30000,
    generateUniqueId: () => requestId,
    cacheProvider,
  });

  await saml.getAuthorizeUrlAsync("", {});
  assert.equal(items.has(requestId), true, "test setup did not persist the request ID");

  const inputs = [
    { SAMLResponse: Buffer.from(response("_p89_assertion_a", "_p89_response_a")).toString("base64") },
    { SAMLResponse: Buffer.from(response("_p89_assertion_b", "_p89_response_b")).toString("base64") },
  ];
  const results = await Promise.all(inputs.map((input) => outcome(saml.validatePostResponseAsync(input))));
  const accepted = results.filter((result) => result === "accepted").length;
  return { mode: atomicConsume ? "atomic-consume" : "get-remove-fallback", results, accepted };
}

async function main() {
  const root = path.resolve(process.argv[2] || ".");
  const packageJson = JSON.parse(read(root, "package.json"));
  assert.equal(packageJson.name, "@node-saml/node-saml");
  assert.equal(packageJson.version, "5.3.0", "the review must target immutable Node-SAML v5.3.0");

  const { SAML } = require(root);
  const xmlModule = require(path.join(root, "lib", "xml.js"));
  const { parseDomFromString, signXml } = xmlModule;
  const sinon = require(require.resolve("sinon", { paths: [root] }));
  const fixture = read(root, "test/static/signatures/valid/response.root-signed.assertion-signed.xml");
  const idpCert = read(root, "test/static/cert.pem");
  const callbackUrl = "http://localhost/saml/consume";

  const signatureMethods = matches(
    fixture,
    /<(?:[A-Za-z0-9_]+:)?SignatureMethod\b[^>]*Algorithm="([^"]+)"/g,
  );
  const digestMethods = matches(
    fixture,
    /<(?:[A-Za-z0-9_]+:)?DigestMethod\b[^>]*Algorithm="([^"]+)"/g,
  );
  const destination = /<samlp:Response\b[^>]*\bDestination="([^"]+)"/.exec(fixture);
  const recipient = /<saml:SubjectConfirmationData\b[^>]*\bRecipient="([^"]+)"/.exec(fixture);

  assert.ok(signatureMethods.length >= 2, "fixture must contain a signed Response and Assertion");
  assert.ok(digestMethods.length >= 2, "fixture must contain Response and Assertion digests");
  assert.ok(signatureMethods.every((uri) => /rsa-sha1$/i.test(uri)), "fixture should be SHA-1 signed");
  assert.ok(digestMethods.every((uri) => /#sha1$/i.test(uri)), "fixture should use SHA-1 digests");
  assert.ok(destination && destination[1] !== callbackUrl, "fixture must have a mismatched Destination");
  assert.ok(recipient && recipient[1] !== callbackUrl, "fixture must have a mismatched bearer Recipient");

  const clock = sinon.useFakeTimers({
    now: Date.parse("2020-09-25T16:59:00Z"),
    toFake: ["Date"],
  });

  let acceptedFixture = false;
  try {
    const saml = new SAML({
      callbackUrl,
      idpCert,
      issuer: "onesaml_login",
      idpIssuer: "https://evil-corp.com",
      audience: false,
      wantAuthnResponseSigned: true,
      wantAssertionsSigned: true,
    });
    const result = await saml.validatePostResponseAsync({
      SAMLResponse: Buffer.from(fixture, "utf8").toString("base64"),
    });
    acceptedFixture = Boolean(result && result.profile && result.profile.nameID);
  } finally {
    clock.restore();
  }

  assert.equal(
    acceptedFixture,
    true,
    "v5.3.0 no longer reproduces the pinned signed SHA-1 / mismatched Destination / mismatched Recipient fixture",
  );

  const dtd = await parseWith(parseDomFromString, "<!DOCTYPE Response><Response/>");
  const malformed = await parseWith(parseDomFromString, "<Response><Assertion></Response>");

  const xml2js = require(require.resolve("xml2js", { paths: [root] }));
  const cdataValue = "alpha ]]> beta ]]> gamma";
  const plainXml = new xml2js.Builder({ headless: true }).buildObject({ root: cdataValue });
  const plainRoundTrip = await xml2js.parseStringPromise(plainXml, { explicitArray: false });
  const cdataXml = new xml2js.Builder({ headless: true, cdata: true }).buildObject({ root: cdataValue });
  let cdataRoundTripValue;
  let cdataRoundTripError = null;
  try {
    const parsed = await xml2js.parseStringPromise(cdataXml, { explicitArray: false });
    cdataRoundTripValue = parsed.root;
  } catch (error) {
    cdataRoundTripError = String(error && error.message ? error.message : error);
  }

  const source = {
    xml: read(root, "src/xml.ts"),
    saml: read(root, "src/saml.ts"),
    types: read(root, "src/types.ts"),
  };
  assert.match(source.types, /consumeAsync\?\s*\(/, "candidate cache interface no longer exposes optional consumeAsync");
  assert.match(source.types, /saveIfAbsentAsync\?\s*\(/, "candidate cache interface no longer exposes optional saveIfAbsentAsync");
  assert.match(
    source.saml,
    /const value = await cacheProvider\.getAsync\(requestId\);\s*await cacheProvider\.removeAsync\(requestId\);/,
    "candidate get/remove fallback changed; re-review cache semantics",
  );
  assert.match(source.saml, /function warnIfDestinationIsNot/);
  assert.match(source.saml, /function warnIfNoBearerConfirmationNames/);
  assert.match(source.saml, /warnDeprecated\(/);
  assert.match(source.saml, /Buffer\.from\(container\.SAMLResponse,\s*"base64"\)/);
  assert.match(source.xml, /new xmldom\.DOMParser/);
  assert.match(source.xml, /errorHandler:\s*\{\s*error:\s*errHandler,\s*fatalError:\s*errHandler\s*\}/);
  assert.doesNotMatch(
    source.xml.slice(source.xml.indexOf("export const parseDomFromString"), source.xml.indexOf("export const parseXml2JsFromString")),
    /doctype|documentType/i,
    "parser boundary now contains explicit doctype handling; update the source review",
  );

  const fallbackRace = await exerciseRequestRace(SAML, signXml, root, false);
  const atomicRace = await exerciseRequestRace(SAML, signXml, root, true);
  assert.equal(
    fallbackRace.accepted,
    2,
    "the deterministic no-consumeAsync race did not reproduce; inspect whether the library changed",
  );
  assert.equal(
    atomicRace.accepted,
    1,
    "atomic consumeAsync control should admit exactly one concurrent callback",
  );

  const xml2jsVersion = JSON.parse(
    fs.readFileSync(require.resolve("xml2js/package.json", { paths: [root] }), "utf8"),
  ).version;

  const report = {
    candidate: {
      name: packageJson.name,
      version: packageJson.version,
      license: packageJson.license,
      engines: packageJson.engines,
    },
    signedFixture: {
      accepted: acceptedFixture,
      signatureMethods,
      digestMethods,
      configuredCallbackUrl: callbackUrl,
      fixtureDestination: destination[1],
      fixtureRecipient: recipient[1],
      mismatchedDestinationAndRecipientAccepted: acceptedFixture,
    },
    parser: {
      doctypeAccepted: dtd.accepted,
      doctypePresentInDom: dtd.hasDoctype,
      malformedXmlRejected: !malformed.accepted,
      malformedXmlError: malformed.error || null,
    },
    xml2jsCdata: {
      version: xml2jsVersion,
      plainTextRoundTripPreserved: plainRoundTrip.root === cdataValue,
      cdataRoundTripPreserved: cdataRoundTripValue === cdataValue,
      cdataRoundTripError,
      cdataOutput: cdataXml,
      nodeSamlBuilderEnablesCdata: /cdata\s*:\s*true/.test(source.xml),
    },
    requestIdRace: {
      withoutAtomicConsume: fallbackRace,
      withAtomicConsume: atomicRace,
    },
    disposition:
      "This probe is intentionally expected to reproduce security limitations in the candidate. A green probe means the limitations were reproduced; it is not SAML security approval.",
  };

  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}

main().catch((error) => {
  process.stderr.write(String(error && error.stack ? error.stack : error) + "\n");
  process.exitCode = 1;
});
