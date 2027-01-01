import { request as httpsRequest } from "node:https";
import type { IncomingMessage } from "node:http";
import { TextDecoder } from "node:util";

const MAX_REQUEST_BYTES = 256 * 1024;
const MAX_RESPONSE_BYTES = 512 * 1024;
const REQUEST_TIMEOUT_MS = 5_000;

export class SamlProtocolServiceError extends Error {
  constructor() {
    super("SAML_PROTOCOL_SERVICE_UNAVAILABLE");
    this.name = "SamlProtocolServiceError";
  }
}

function readResponse(response: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const clearChunks = () => {
      for (const chunk of chunks) chunk.fill(0);
      chunks.length = 0;
    };
    const fail = (failure: Error) => {
      if (settled) return;
      settled = true;
      clearChunks();
      reject(failure);
    };

    response.on("error", fail);
    response.on("aborted", () => fail(new Error("protocol response aborted")));
    response.on("close", () => {
      if (!response.complete) fail(new Error("protocol response closed before completion"));
    });

    const mediaType = response.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase();
    if (mediaType !== "application/json") {
      fail(new Error("invalid protocol response content type"));
      response.destroy();
      return;
    }

    response.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      // Own each chunk so cleanup never mutates a buffer owned by the HTTP runtime.
      const bytes = Buffer.from(chunk);
      total += bytes.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        bytes.fill(0);
        fail(new Error("response too large"));
        response.destroy();
        return;
      }
      chunks.push(bytes);
    });
    response.on("end", () => {
      if (settled) return;
      settled = true;
      let body: Buffer | undefined;
      try {
        body = Buffer.concat(chunks, total);
        const raw = new TextDecoder("utf-8", { fatal: true }).decode(body);
        const value: unknown = JSON.parse(raw);
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
          throw new Error("protocol response must be a JSON object");
        }
        resolve(value);
      } catch {
        reject(new Error("invalid protocol response"));
      } finally {
        body?.fill(0);
        clearChunks();
      }
    });
  });
}

async function call<T>(
  method: "POST",
  path: "/internal/v1/saml/requests" | "/internal/v1/saml/responses/validate" | "/internal/v1/saml/handoffs/consume",
  body: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  try {
    const base = process.env.HELIXIS_SAML_PROTOCOL_SERVICE_URL;
    const cert = process.env.HELIXIS_SAML_PROTOCOL_CLIENT_CERT_PEM;
    const key = process.env.HELIXIS_SAML_PROTOCOL_CLIENT_KEY_PEM;
    const ca = process.env.HELIXIS_SAML_PROTOCOL_CA_PEM;
    if (!base || !cert || !key || !ca) throw new SamlProtocolServiceError();
    const baseUrl = new URL(base);
    const url = new URL(path, baseUrl);
    if (baseUrl.protocol !== "https:" || url.protocol !== "https:" ||
        url.origin !== baseUrl.origin || baseUrl.username || baseUrl.password ||
        baseUrl.search || baseUrl.hash || baseUrl.pathname !== "/") {
      throw new SamlProtocolServiceError();
    }

    // A caller-provided Buffer is borrowed (the ACS route owns and clears it).
    // JSON serialization creates a private copy owned by this client.
    const borrowedPayload = Buffer.isBuffer(body);
    const payload = borrowedPayload ? body as Buffer : Buffer.from(JSON.stringify(body), "utf8");
    let payloadCleared = false;
    const clearOwnedPayload = () => {
      if (!borrowedPayload && !payloadCleared) {
        payload.fill(0);
        payloadCleared = true;
      }
    };
    if (payload.byteLength > MAX_REQUEST_BYTES) {
      clearOwnedPayload();
      throw new SamlProtocolServiceError();
    }

    return await new Promise<T>((resolve, reject) => {
      let settled = false;
      const fail = () => {
        clearOwnedPayload();
        if (settled) return;
        settled = true;
        reject(new SamlProtocolServiceError());
      };

      let req: ReturnType<typeof httpsRequest>;
      try {
        req = httpsRequest({
          protocol: "https:",
          hostname: url.hostname,
          port: url.port || 443,
          path: url.pathname,
          method,
          cert,
          key,
          ca,
          rejectUnauthorized: true,
          servername: url.hostname,
          timeout: REQUEST_TIMEOUT_MS,
          headers: {
            Accept: "application/json",
            "Content-Type": borrowedPayload ? "application/x-www-form-urlencoded" : "application/json",
            "Content-Length": String(payload.byteLength),
            Connection: "close",
            ...headers,
          },
        }, (response) => {
          // The peer has received the request before it can answer. This is a
          // defensive second release path if the write callback did not run.
          clearOwnedPayload();
          const status = response.statusCode ?? 500;
          if (status < 200 || status >= 300) {
            response.destroy();
            fail();
            return;
          }
          void readResponse(response).then((value) => {
            if (settled) return;
            settled = true;
            resolve(value as T);
          }).catch(fail);
        });
      } catch {
        fail();
        return;
      }

      req.on("timeout", () => {
        clearOwnedPayload();
        req.destroy(new Error("timeout"));
      });
      req.on("error", fail);
      try {
        // Node invokes the callback after it has finished with this chunk.
        // The borrowed ACS Buffer is never mutated by this client.
        req.write(payload, clearOwnedPayload);
        req.end();
      } catch {
        fail();
      }
    });
  } catch {
    throw new SamlProtocolServiceError();
  }
}

export interface SamlStartResult {
  redirectUri: string;
  requestId: string;
  providerVersion: number;
}

export interface SamlValidateResult {
  handoffCode: string;
  providerVersion: number;
}

export interface SamlConsumeResult {
  tenantId: string;
  providerId: string;
  providerVersion: number;
  authnRequestId: string;
  spEntityId: string;
  acsUrl: string;
  identityEnvelopeJson: string;
}

export function startSamlAuthentication(input: {
  tenantId: string;
  providerId: string;
  browserCorrelationValue: string;
}): Promise<SamlStartResult> {
  return call("POST", "/internal/v1/saml/requests", input);
}

export function validateSamlResponse(input: {
  tenantId: string;
  providerId: string;
  browserCorrelationValue: string;
  rawFormBody: Buffer;
}): Promise<SamlValidateResult> {
  return call("POST", "/internal/v1/saml/responses/validate", input.rawFormBody, {
    "X-Helixis-SAML-Tenant": input.tenantId,
    "X-Helixis-SAML-Provider": input.providerId,
    "X-Helixis-SAML-Browser-Correlation": input.browserCorrelationValue,
  });
}

export function consumeSamlHandoff(input: {
  tenantId: string;
  providerId: string;
  providerVersion: number;
  handoffCode: string;
  browserCorrelationValue: string;
}): Promise<SamlConsumeResult> {
  return call("POST", "/internal/v1/saml/handoffs/consume", input);
}
