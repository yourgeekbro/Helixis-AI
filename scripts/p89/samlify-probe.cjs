"use strict";

const fs = require("node:fs");
const path = require("node:path");

function read(root, name) {
  return fs.readFileSync(path.join(root, name), "utf8");
}

function sliceBetween(source, start, end) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt + start.length);
  if (startAt < 0 || endAt < 0) {
    throw new Error("Unable to locate source region: " + start);
  }
  return source.slice(startAt, endAt);
}

async function main() {
  const root = path.resolve(process.argv[2] || ".");
  const pkg = JSON.parse(read(root, "package.json"));
  if (pkg.name !== "samlify" || pkg.version !== "2.15.1") {
    throw new Error("Expected exact samlify 2.15.1 release source; found " + pkg.name + "@" + pkg.version);
  }

  const flow = read(root, "src/flow.ts");
  const saml = read(root, "src/libsaml.ts");
  const api = read(root, "src/api.ts");
  const types = read(root, "src/types.ts");
  const entitySp = read(root, "src/entity-sp.ts");
  const verifier = sliceBetween(saml, "function assertAllowedXmlSignatureAlgorithms", "const libSaml = () =>");
  const responseFlow = sliceBetween(flow, "async function postFlow", "async function");

  let doctypeAccepted = null;
  let doctypeError = null;
  let doctypePresentInDom = null;
  let entityText = null;
  let malformedXmlRejected = false;
  let malformedXmlError = null;
  try {
    const { getContext, setDOMParserOptions } = require(path.join(root, "build", "src", "api.js"));
    setDOMParserOptions();
    const dom = getContext().dom;
    const parsed = dom.parseFromString('<!DOCTYPE r [<!ENTITY xxe "secret">]><r>&xxe;</r>', "text/xml");
    doctypeAccepted = true;
    doctypePresentInDom = Boolean(parsed.doctype) ||
      Array.from(parsed.childNodes || []).some((node) => node.nodeType === 10);
    entityText = parsed.documentElement ? parsed.documentElement.textContent : null;
    try {
      dom.parseFromString("<Response><Assertion></Response>", "text/xml");
    } catch (error) {
      malformedXmlRejected = true;
      malformedXmlError = String(error && error.message ? error.message : error);
    }
  } catch (error) {
    doctypeAccepted = false;
    doctypeError = String(error && error.message ? error.message : error);
  }

  const findings = {
    package: {
      name: pkg.name,
      version: pkg.version,
      license: pkg.license,
      exactSourceCommit: "be4a2cd5c0a54ebf76e1da0d10fd52a5d3baa734",
      dependencies: pkg.dependencies,
      schemaValidatorIsDevDependency: Boolean(pkg.devDependencies && pkg.devDependencies["@authenio/samlify-xsd-schema-validator"]),
    },
    xmlParser: {
      defaultParserUsesFailClosedErrorCallback: /dom:\s*new Dom\(\{\s*onError:\s*xxeSafeOnError\s*\}\)/.test(api),
      defaultHandlerThrowsOnParseErrors: /if \(level === 'error'\)[\s\S]*?throw new Error/.test(api),
      doctypeAccepted,
      doctypeError,
      doctypePresentInDom,
      internalEntityText: entityText,
      ingressRejectsDoctypeBeforeParser: saml.includes("input.includes('<!DOCTYPE')") && saml.includes('assertPlainXml(input)'),
      malformedXmlRejectedByDefaultParser: malformedXmlRejected,
      malformedXmlError,
      isValidXmlRejectsWhenSchemaValidatorMissing: /if \(!validate\)[\s\S]*?Promise\.reject\(new Error/.test(saml),
      explicitSchemaValidatorRegistrationRequired: /setSchemaValidator/.test(api) && /await validate\(input\)/.test(saml),
      explicitResourceOrBodyLimitsFound: /maxBodyBytes|maxPost|bodyLimit|maxXmlBytes|maxMessageBytes/.test(flow + api),
    },
    signatureValidation: {
      signatureAndDigestAllowlistExists: /SignatureMethod[\s\S]*DigestMethod/.test(verifier),
      allowlistChecksCanonicalization: /CanonicalizationMethod/.test(verifier),
      allowlistChecksTransforms: /Transform/.test(verifier),
      publicAssertionSignatureRequirementOption: /requireAssertionSignature/.test(saml + flow),
      responseSignatureRequirementOption: /requireMessageSignature/.test(saml + flow),
      flowReadsWantAssertionsSigned: /wantAssertionsSigned/.test(flow),
      embeddedCertificateMustMatchMetadata: saml.includes('ERROR_UNMATCH_CERTIFICATE_DECLARATION_IN_METADATA') && saml.includes('getX509Certificate(certUse.signing)'),
      verifiedAssertionIsReturnedFromSignatureCoveredXml: /getSignedReferences\(\)\[0\]/.test(saml),
    },
    endpointValidation: {
      missingResponseDestinationAcceptedByHelper: /return !destination \|\| locations\.includes\(destination\)/.test(flow),
      missingBearerRecipientWarnsRatherThanRejects: /if \(checkRecipient && !recipient\)[\s\S]*?console\.warn/.test(flow),
      mismatchRecipientRejected: /if \(checkRecipient && recipient && !locations\.includes\(recipient\)\)[\s\S]*?ERR_RECIPIENT_MISMATCH/.test(flow),
      audienceRestrictionRequiredByDefault: /restrictions\.length > 0 && restrictions\.every/.test(flow),
    },
    transactionAndReplay: {
      requestIdValidatedAgainstCallerSuppliedExpectedValue: /function checkInResponseTo/.test(flow) && /options\.inResponseTo/.test(flow),
      requestCacheProvidedInternally: /requestIdCache/.test(flow),
      replayCacheIsOptional: /if \(!replayCache\)[\s\S]*?return null/.test(flow),
      replayCacheContractRequiresAtomicInsertIfAbsent: /saveIfAbsent\(key: string, expiresAt: Date\)/.test(types),
      defaultAllowsUnsolicitedResponse: /allowUnsolicitedResponse:\s*true/.test(entitySp),
    },
    postIngress: {
      readsBase64FormValue: /const encodedRequest =[\s\S]*?base64Decode\(encodedRequest\)/.test(responseFlow),
      bodySizeBoundBeforeDecode: /byteLength|content-length|bodyLimit|maxBody/.test(responseFlow),
      asynchronousTimeoutInLibrary: /AbortSignal|AbortController|timeout/.test(responseFlow),
    },
    disposition: "Static/source probes report constraints, not proof of runtime exploitability or security approval. A human reviewer must check every finding against the immutable source and tests.",
  };

  process.stdout.write(JSON.stringify(findings, null, 2) + "\n");
}

main().catch((error) => {
  process.stderr.write(String(error && error.stack ? error.stack : error) + "\n");
  process.exitCode = 1;
});
