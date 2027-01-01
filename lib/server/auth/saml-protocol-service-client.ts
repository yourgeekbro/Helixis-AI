import { request as httpsRequest } from "node:https";
import type { IncomingMessage } from "node:http";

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
    response.on("data", (chunk: Buffer | string) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += bytes.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        response.destroy(new Error("response too large"));
        return;
      }
      chunks.push(bytes);
    });
    response.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : null);
      } catch { reject(new Error("invalid protocol response")); }
    });
    response.on("error", reject);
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
    const payload = Buffer.isBuffer(body)
      ? body
      : Buffer.from(JSON.stringify(body), "utf8");
    if (payload.byteLength > MAX_REQUEST_BYTES) throw new SamlProtocolServiceError();

    return await new Promise<T>((resolve, reject) => {
      const req = httpsRequest({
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
          "Content-Type": Buffer.isBuffer(body) ? "application/x-www-form-urlencoded" : "application/json",
          "Content-Length": String(payload.byteLength),
          Connection: "close",
          ...headers,
        },
      }, (response) => {
        void readResponse(response).then((value) => {
          if ((response.statusCode ?? 500) < 200 || (response.statusCode ?? 500) >= 300) {
            reject(new SamlProtocolServiceError());
            return;
          }
          resolve(value as T);
        }).catch(() => reject(new SamlProtocolServiceError()));
      });
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", () => reject(new SamlProtocolServiceError()));
      req.write(payload);
      req.end();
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
