import * as https from "node:https";
import type { IncomingMessage } from "node:http";

export interface SamlProviderStartContext {
  providerVersion: number;
  idpEntityId: string;
  idpSsoUrl: string;
  spEntityId: string;
  acsUrl: string;
  maxAuthenticationAgeSeconds: number;
  authnRequestsSigned: boolean;
}

export interface SamlStartResult extends SamlProviderStartContext {
  redirectUri: string;
  authnRequestId: string;
}

export interface SamlResponseValidationResult {
  oneTimeHandoffCode: string;
  providerVersion: number;
}

export interface SamlHandoffConsumeRequest {
  expectedTenantId: string;
  expectedProviderId: string;
  expectedProviderVersion: number;
  code: string;
  browserCorrelation: string;
}

export class SamlJavaServiceError extends Error {
  constructor(public readonly status: number | null) {
    super("SAML_PRIVATE_SERVICE_REQUEST_FAILED");
    this.name = "SamlJavaServiceError";
  }
}

interface TlsConfiguration {
  baseUrl: URL;
  cert: string;
  key: string;
  ca: string;
  timeoutMs: number;
}

function requiredPem(name: string): string {
  const value = process.env[name]?.replace(/\\n/g, "\n").trim();
  if (!value || value.length > 65536 || !value.includes("-----BEGIN ")) {
    throw new SamlJavaServiceError(null);
  }
  return value;
}

function loadTlsConfiguration(): TlsConfiguration {
  const rawUrl = process.env.HELIXIS_SAML_SERVICE_URL?.trim();
  if (!rawUrl) throw new SamlJavaServiceError(null);
  let baseUrl: URL;
  try {
    baseUrl = new URL(rawUrl);
  } catch {
    throw new SamlJavaServiceError(null);
  }
  if (baseUrl.protocol !== "https:" || !baseUrl.hostname || baseUrl.username
      || baseUrl.password || baseUrl.search || baseUrl.hash
      || (baseUrl.pathname !== "/" && baseUrl.pathname !== "")) {
    throw new SamlJavaServiceError(null);
  }
  const timeoutMs = Number(process.env.HELIXIS_SAML_SERVICE_TIMEOUT_MS ?? "5000");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 10000) {
    throw new SamlJavaServiceError(null);
  }
  return {
    baseUrl,
    cert: requiredPem("HELIXIS_SAML_CLIENT_CERT_PEM"),
    key: requiredPem("HELIXIS_SAML_CLIENT_KEY_PEM"),
    ca: requiredPem("HELIXIS_SAML_SERVICE_CA_PEM"),
    timeoutMs,
  };
}

function endpoint(baseUrl: URL, path: string): URL {
  const url = new URL(path, baseUrl);
  if (url.origin !== baseUrl.origin || url.protocol !== "https:"
      || url.username || url.password || url.hash) {
    throw new SamlJavaServiceError(null);
  }
  return url;
}

function collectJsonResponse(
  response: IncomingMessage,
  maximumBytes: number,
  resolve: (value: Buffer) => void,
  reject: (reason: Error) => void,
): void {
  const status = response.statusCode ?? 0;
  const contentType = String(response.headers["content-type"] ?? "").split(";", 1)[0].trim().toLowerCase();
  const declaredLength = Number(response.headers["content-length"] ?? "0");
  if (declaredLength > maximumBytes) {
    response.destroy();
    reject(new SamlJavaServiceError(status || null));
    return;
  }
  if (contentType !== "application/json") {
    response.destroy();
    reject(new SamlJavaServiceError(status || null));
    return;
  }

  const chunks: Buffer[] = [];
  let total = 0;
  response.on("data", (chunk: Buffer | string) => {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += bytes.length;
    if (total > maximumBytes) {
      response.destroy();
      reject(new SamlJavaServiceError(status || null));
      return;
    }
    chunks.push(Buffer.from(bytes));
  });
  response.on("end", () => {
    if (status < 200 || status >= 300) {
      reject(new SamlJavaServiceError(status));
      return;
    }
    resolve(Buffer.concat(chunks, total));
  });
  response.on("error", () => reject(new SamlJavaServiceError(status || null)));
}

function requestBytes(
  configuration: TlsConfiguration,
  method: "GET" | "POST",
  path: string,
  body: Buffer | null,
  contentType: string | null,
  extraHeaders: Record<string, string> = {},
  maximumResponseBytes = 32768,
): Promise<Buffer> {
  const url = endpoint(configuration.baseUrl, path);
  const agent = new https.Agent({
    cert: configuration.cert,
    key: configuration.key,
    ca: configuration.ca,
    rejectUnauthorized: true,
    minVersion: "TLSv1.2",
    maxVersion: "TLSv1.3",
    keepAlive: false,
  });

  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      agent.destroy();
      reject(error);
    };
    const headers: Record<string, string> = {
      Accept: "application/json",
      Connection: "close",
      ...extraHeaders,
    };
    if (body) {
      headers["Content-Length"] = String(body.length);
      if (contentType) headers["Content-Type"] = contentType;
    }

    const outgoing = https.request(url, { method, headers, agent }, (incoming) => {
      collectJsonResponse(incoming, maximumResponseBytes, (value) => {
        if (settled) return;
        settled = true;
        agent.destroy();
        resolve(value);
      }, fail);
    });
    outgoing.on("error", () => fail(new SamlJavaServiceError(null)));
    outgoing.setTimeout(configuration.timeoutMs, () => {
      outgoing.destroy();
      fail(new SamlJavaServiceError(null));
    });
    if (body) outgoing.write(body);
    outgoing.end();
  });
}

function parseJson<T>(bytes: Buffer): T {
  try {
    return JSON.parse(bytes.toString("utf8")) as T;
  } catch {
    throw new SamlJavaServiceError(null);
  } finally {
    bytes.fill(0);
  }
}

export class SamlJavaServiceClient {
  private readonly tls: TlsConfiguration;

  constructor() {
    this.tls = loadTlsConfiguration();
  }

  async getStartContext(tenantId: string, providerId: string): Promise<SamlProviderStartContext> {
    const path = "/internal/v1/saml/providers/"
      + encodeURIComponent(tenantId) + "/"
      + encodeURIComponent(providerId) + "/start-context";
    const bytes = await requestBytes(this.tls, "GET", path, null, null);
    return parseJson<SamlProviderStartContext>(bytes);
  }

  async start(input: {
    tenantId: string;
    providerId: string;
    providerVersion: number;
    acsUrl: string;
    browserCorrelation: string;
  }): Promise<SamlStartResult> {
    const body = Buffer.from(JSON.stringify(input), "utf8");
    let bytes: Buffer;
    try {
      bytes = await requestBytes(
        this.tls, "POST", "/internal/v1/saml/requests", body, "application/json",
      );
    } finally {
      body.fill(0);
    }
    return parseJson<SamlStartResult>(bytes);
  }

  async validateResponse(input: {
    tenantId: string;
    providerId: string;
    browserCorrelation: string;
    rawFormBody: Buffer;
  }): Promise<SamlResponseValidationResult> {
    const bytes = await requestBytes(
      this.tls,
      "POST",
      "/internal/v1/saml/responses/validate/"
        + encodeURIComponent(input.tenantId) + "/"
        + encodeURIComponent(input.providerId),
      input.rawFormBody,
      "application/x-www-form-urlencoded",
      { "X-Helixis-SAML-Browser-Correlation": input.browserCorrelation },
    );
    return parseJson<SamlResponseValidationResult>(bytes);
  }

  async consumeHandoff(input: SamlHandoffConsumeRequest): Promise<Buffer> {
    const body = Buffer.from(JSON.stringify(input), "utf8");
    try {
      return await requestBytes(
        this.tls, "POST", "/internal/v1/saml/handoffs/consume",
        body, "application/json", {}, 16384,
      );
    } finally {
      body.fill(0);
    }
  }
}

export function createSamlJavaServiceClient(): SamlJavaServiceClient {
  return new SamlJavaServiceClient();
}
