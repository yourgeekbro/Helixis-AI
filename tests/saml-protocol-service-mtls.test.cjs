"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const https = require("node:https");

const protocol = require("../.test-dist/lib/server/auth/saml-protocol-service-client.js");
const SamlProtocolServiceError = protocol.SamlProtocolServiceError;

function openssl(args) {
  execFileSync("openssl", args, { stdio: "ignore" });
}

function createCertificates(directory) {
  const caKey = path.join(directory, "ca.key");
  const caCert = path.join(directory, "ca.crt");
  openssl([
    "req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-keyout", caKey, "-out", caCert, "-days", "2", "-sha256",
    "-subj", "/CN=Helixis Synthetic Test CA",
  ]);

  const serverKey = path.join(directory, "server.key");
  const serverCsr = path.join(directory, "server.csr");
  const serverCert = path.join(directory, "server.crt");
  const serverExtensions = path.join(directory, "server.ext");
  fs.writeFileSync(serverExtensions,
    "basicConstraints=CA:FALSE\n" +
    "keyUsage=digitalSignature,keyEncipherment\n" +
    "extendedKeyUsage=serverAuth\n" +
    "subjectAltName=DNS:localhost\n");
  openssl([
    "req", "-new", "-newkey", "rsa:2048", "-nodes",
    "-keyout", serverKey, "-out", serverCsr, "-subj", "/CN=localhost",
  ]);
  openssl([
    "x509", "-req", "-in", serverCsr, "-CA", caCert, "-CAkey", caKey,
    "-CAcreateserial", "-out", serverCert, "-days", "2", "-sha256",
    "-extfile", serverExtensions,
  ]);

  const clientKey = path.join(directory, "client.key");
  const clientCsr = path.join(directory, "client.csr");
  const clientCert = path.join(directory, "client.crt");
  const clientExtensions = path.join(directory, "client.ext");
  fs.writeFileSync(clientExtensions,
    "basicConstraints=CA:FALSE\n" +
    "keyUsage=digitalSignature\n" +
    "extendedKeyUsage=clientAuth\n" +
    "subjectAltName=URI:spiffe://helixis.test/workloads/nextjs\n");
  openssl([
    "req", "-new", "-newkey", "rsa:2048", "-nodes",
    "-keyout", clientKey, "-out", clientCsr, "-subj", "/CN=synthetic-nextjs",
  ]);
  openssl([
    "x509", "-req", "-in", clientCsr, "-CA", caCert, "-CAkey", caKey,
    "-CAcreateserial", "-out", clientCert, "-days", "2", "-sha256",
    "-extfile", clientExtensions,
  ]);

  const otherCaKey = path.join(directory, "other-ca.key");
  const otherCaCert = path.join(directory, "other-ca.crt");
  openssl([
    "req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-keyout", otherCaKey, "-out", otherCaCert, "-days", "2", "-sha256",
    "-subj", "/CN=Untrusted Synthetic Test CA",
  ]);

  return {
    ca: fs.readFileSync(caCert, "utf8"),
    clientCert: fs.readFileSync(clientCert, "utf8"),
    clientKey: fs.readFileSync(clientKey, "utf8"),
    serverCert: fs.readFileSync(serverCert, "utf8"),
    serverKey: fs.readFileSync(serverKey, "utf8"),
    otherCa: fs.readFileSync(otherCaCert, "utf8"),
  };
}

function restoreEnvironment(previous) {
  for (const [name, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

test("Next.js SAML protocol client enforces mutual TLS and strict bounded JSON transport", {
  timeout: 30_000,
}, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "helixis-saml-mtls-"));
  const names = [
    "HELIXIS_SAML_PROTOCOL_SERVICE_URL",
    "HELIXIS_SAML_PROTOCOL_CLIENT_CERT_PEM",
    "HELIXIS_SAML_PROTOCOL_CLIENT_KEY_PEM",
    "HELIXIS_SAML_PROTOCOL_CA_PEM",
  ];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  let server;
  try {
    const certificates = createCertificates(directory);
    const observed = [];
    let responseMode = "valid";

    server = https.createServer({
      key: certificates.serverKey,
      cert: certificates.serverCert,
      ca: certificates.ca,
      requestCert: true,
      rejectUnauthorized: true,
    }, (request, response) => {
      const chunks = [];
      request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      request.on("end", () => {
        const body = Buffer.concat(chunks);
        const peer = request.socket.getPeerCertificate();
        observed.push({
          method: request.method,
          path: request.url,
          contentType: request.headers["content-type"],
          accept: request.headers.accept,
          tenant: request.headers["x-helixis-saml-tenant"],
          provider: request.headers["x-helixis-saml-provider"],
          correlation: request.headers["x-helixis-saml-browser-correlation"],
          body,
          authorized: request.socket.authorized,
          subjectAltName: peer.subjectaltname,
        });

        if (responseMode === "wrong-content-type") {
          response.writeHead(200, { "content-type": "text/plain" });
          response.end('{"ok":true}');
        } else if (responseMode === "invalid-utf8") {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0xff, 0x7d]));
        } else if (responseMode === "array") {
          response.writeHead(200, { "content-type": "application/json" });
          response.end("[]");
        } else if (responseMode === "oversized") {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(Buffer.alloc(512 * 1024 + 1, 0x20));
        } else if (responseMode === "unavailable") {
          response.writeHead(503, { "content-type": "application/json" });
          response.end('{"error":"unavailable"}');
        } else {
          let bodyValue;
          if (request.url === "/internal/v1/saml/requests") {
            bodyValue = {
              redirectUri: "https://idp.example.test/sso?SAMLRequest=synthetic",
              requestId: "_" + "R".repeat(43),
              providerVersion: 7,
            };
          } else if (request.url === "/internal/v1/saml/responses/validate") {
            bodyValue = { handoffCode: "H".repeat(43), providerVersion: 7 };
          } else {
            bodyValue = {
              tenantId: "tenant-a",
              providerId: "hospital-a",
              providerVersion: 7,
              authnRequestId: "_" + "R".repeat(43),
              spEntityId: "https://helixis.example.test/saml",
              acsUrl: "https://helixis.example.test/acs",
              identityEnvelopeJson: "synthetic-encrypted-envelope",
            };
          }
          response.writeHead(200, {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
          });
          response.end(JSON.stringify(bodyValue));
        }
      });
    });
    server.on("tlsClientError", () => {});
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    process.env.HELIXIS_SAML_PROTOCOL_SERVICE_URL = "https://localhost:" + address.port;
    process.env.HELIXIS_SAML_PROTOCOL_CLIENT_CERT_PEM = certificates.clientCert;
    process.env.HELIXIS_SAML_PROTOCOL_CLIENT_KEY_PEM = certificates.clientKey;
    process.env.HELIXIS_SAML_PROTOCOL_CA_PEM = certificates.ca;

    const capturedJsonRequestBuffers = [];
    const originalRequestBufferFrom = Buffer.from;
    Buffer.from = function (...args) {
      const value = originalRequestBufferFrom.apply(Buffer, args);
      if (typeof args[0] === "string" && args[1] === "utf8"
          && args[0].includes('"browserCorrelationValue"')) {
        capturedJsonRequestBuffers.push(value);
      }
      return value;
    };
    let started;
    try {
      started = await protocol.startSamlAuthentication({
        tenantId: "tenant-a",
        providerId: "hospital-a",
        browserCorrelationValue: "C".repeat(43),
      });
    } finally {
      Buffer.from = originalRequestBufferFrom;
    }
    assert.equal(started.providerVersion, 7);
    assert.equal(started.requestId, "_" + "R".repeat(43));
    assert.equal(capturedJsonRequestBuffers.length, 1,
      "JSON request serialization should create one client-owned request Buffer");
    assert.deepEqual(capturedJsonRequestBuffers[0],
      Buffer.alloc(capturedJsonRequestBuffers[0].length),
      "the client-owned JSON request Buffer must be cleared after transmission");

    const rawFormBody = Buffer.from("SAMLResponse=synthetic&RelayState=opaque", "utf8");
    const validated = await protocol.validateSamlResponse({
      tenantId: "tenant-a",
      providerId: "hospital-a",
      browserCorrelationValue: "C".repeat(43),
      rawFormBody,
    });
    assert.equal(rawFormBody.toString("utf8"), "SAMLResponse=synthetic&RelayState=opaque",
      "the client must not mutate a caller-owned request Buffer");

    assert.equal(validated.handoffCode, "H".repeat(43));

    const originalConcat = Buffer.concat;
    const originalFrom = Buffer.from;
    const responseBodies = [];
    const responseChunks = [];
    const responseMarker = originalFrom("identityEnvelopeJson", "utf8");
    Buffer.concat = function (...args) {
      const value = originalConcat.apply(Buffer, args);
      if (value.includes(responseMarker)) responseBodies.push(value);
      return value;
    };
    Buffer.from = function (...args) {
      const value = originalFrom.apply(Buffer, args);
      if (Buffer.isBuffer(args[0]) && args[0].includes(responseMarker)) responseChunks.push(value);
      return value;
    };
    let consumed;
    try {
      consumed = await protocol.consumeSamlHandoff({
        tenantId: "tenant-a",
        providerId: "hospital-a",
        providerVersion: 7,
        handoffCode: "H".repeat(43),
        browserCorrelationValue: "C".repeat(43),
      });
    } finally {
      Buffer.concat = originalConcat;
      Buffer.from = originalFrom;
    }
    assert.equal(consumed.identityEnvelopeJson, "synthetic-encrypted-envelope");
    assert.equal(responseBodies.length, 1, "the response reader should assemble exactly one owned body buffer");
    assert.deepEqual(responseBodies[0], Buffer.alloc(responseBodies[0].length),
      "the assembled response body buffer must be cleared after JSON parsing");
    assert.ok(responseChunks.length >= 1, "the response reader should own at least one chunk copy");
    for (const chunk of responseChunks) {
      assert.deepEqual(chunk, Buffer.alloc(chunk.length),
        "owned HTTP response chunk copies must be cleared after parsing");
    }

    assert.deepEqual(observed.map((entry) => entry.path), [
      "/internal/v1/saml/requests",
      "/internal/v1/saml/responses/validate",
      "/internal/v1/saml/handoffs/consume",
    ]);
    for (const entry of observed) {
      assert.equal(entry.method, "POST");
      assert.equal(entry.accept, "application/json");
      assert.equal(entry.authorized, true, "the protocol service must authenticate the client certificate");
      assert.match(entry.subjectAltName, /spiffe:\/\/helixis\.test\/workloads\/nextjs/);
    }
    assert.equal(observed[0].contentType, "application/json");
    assert.deepEqual(JSON.parse(observed[0].body.toString("utf8")), {
      tenantId: "tenant-a",
      providerId: "hospital-a",
      browserCorrelationValue: "C".repeat(43),
    });
    assert.equal(observed[1].contentType, "application/x-www-form-urlencoded");
    assert.equal(observed[1].tenant, "tenant-a");
    assert.equal(observed[1].provider, "hospital-a");
    assert.equal(observed[1].correlation, "C".repeat(43));
    assert.equal(observed[1].body.toString("utf8"), "SAMLResponse=synthetic&RelayState=opaque");
    assert.equal(observed[2].contentType, "application/json");
    assert.deepEqual(JSON.parse(observed[2].body.toString("utf8")), {
      tenantId: "tenant-a",
      providerId: "hospital-a",
      providerVersion: 7,
      handoffCode: "H".repeat(43),
      browserCorrelationValue: "C".repeat(43),
    });

    const beforeRejectedRequests = observed.length;
    process.env.HELIXIS_SAML_PROTOCOL_CA_PEM = certificates.otherCa;
    await assert.rejects(
      () => protocol.startSamlAuthentication({
        tenantId: "tenant-a", providerId: "hospital-a", browserCorrelationValue: "C".repeat(43),
      }),
      SamlProtocolServiceError,
    );
    assert.equal(observed.length, beforeRejectedRequests,
      "an untrusted server certificate must fail during the TLS handshake");
    process.env.HELIXIS_SAML_PROTOCOL_CA_PEM = certificates.ca;

    responseMode = "wrong-content-type";
    await assert.rejects(
      () => protocol.startSamlAuthentication({
        tenantId: "tenant-a", providerId: "hospital-a", browserCorrelationValue: "C".repeat(43),
      }),
      SamlProtocolServiceError,
    );

    responseMode = "invalid-utf8";
    await assert.rejects(
      () => protocol.startSamlAuthentication({
        tenantId: "tenant-a", providerId: "hospital-a", browserCorrelationValue: "C".repeat(43),
      }),
      SamlProtocolServiceError,
    );

    responseMode = "array";
    await assert.rejects(
      () => protocol.startSamlAuthentication({
        tenantId: "tenant-a", providerId: "hospital-a", browserCorrelationValue: "C".repeat(43),
      }),
      SamlProtocolServiceError,
    );

    responseMode = "oversized";
    await assert.rejects(
      () => protocol.startSamlAuthentication({
        tenantId: "tenant-a", providerId: "hospital-a", browserCorrelationValue: "C".repeat(43),
      }),
      SamlProtocolServiceError,
    );

    responseMode = "unavailable";
    await assert.rejects(
      () => protocol.startSamlAuthentication({
        tenantId: "tenant-a", providerId: "hospital-a", browserCorrelationValue: "C".repeat(43),
      }),
      SamlProtocolServiceError,
    );

    responseMode = "valid";
    const beforeOversizedRequest = observed.length;
    await assert.rejects(
      () => protocol.validateSamlResponse({
        tenantId: "tenant-a",
        providerId: "hospital-a",
        browserCorrelationValue: "C".repeat(43),
        rawFormBody: Buffer.alloc(256 * 1024 + 1, 0x41),
      }),
      SamlProtocolServiceError,
    );
    assert.equal(observed.length, beforeOversizedRequest,
      "oversized requests must be rejected before opening a network connection");

    const savedClientKey = process.env.HELIXIS_SAML_PROTOCOL_CLIENT_KEY_PEM;
    delete process.env.HELIXIS_SAML_PROTOCOL_CLIENT_KEY_PEM;
    await assert.rejects(
      () => protocol.startSamlAuthentication({
        tenantId: "tenant-a", providerId: "hospital-a", browserCorrelationValue: "C".repeat(43),
      }),
      SamlProtocolServiceError,
    );
    process.env.HELIXIS_SAML_PROTOCOL_CLIENT_KEY_PEM = savedClientKey;
  } finally {
    restoreEnvironment(previous);
    if (server?.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
