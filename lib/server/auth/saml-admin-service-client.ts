import { request as httpsRequest } from "node:https";
import type { IncomingMessage } from "node:http";

const MAX_REQUEST_BYTES = 48 * 1024;
const MAX_RESPONSE_BYTES = 512 * 1024;
const REQUEST_TIMEOUT_MS = 5_000;

export type SamlAdminServiceResult =
  | { ok: true; status: number; body: unknown }
  | { ok: false; status: 503; error: "SAML_ADMIN_SERVICE_UNAVAILABLE" };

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
      } catch { reject(new Error("invalid service response")); }
    });
    response.on("error", reject);
  });
}

/** Private mTLS client. It accepts only fixed internal API paths and never follows redirects. */
export async function callSamlAdminService(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<SamlAdminServiceResult> {
  try {
    if (!path.startsWith("/internal/v1/saml/admin/") || path.includes("..") || path.startsWith("//")) {
      return { ok: false, status: 503, error: "SAML_ADMIN_SERVICE_UNAVAILABLE" };
    }
    const base = process.env.HELIXIS_SAML_ADMIN_SERVICE_URL;
    const cert = process.env.HELIXIS_SAML_ADMIN_CLIENT_CERT_PEM;
    const key = process.env.HELIXIS_SAML_ADMIN_CLIENT_KEY_PEM;
    const ca = process.env.HELIXIS_SAML_ADMIN_CA_PEM;
    if (!base || !cert || !key || !ca) {
      return { ok: false, status: 503, error: "SAML_ADMIN_SERVICE_UNAVAILABLE" };
    }
    const url = new URL(path, base);
    const baseUrl = new URL(base);
    if (url.protocol !== "https:" || url.origin !== baseUrl.origin ||
        baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
      return { ok: false, status: 503, error: "SAML_ADMIN_SERVICE_UNAVAILABLE" };
    }
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body), "utf8");
    if (payload && payload.byteLength > MAX_REQUEST_BYTES) {
      return { ok: false, status: 503, error: "SAML_ADMIN_SERVICE_UNAVAILABLE" };
    }

    return await new Promise<SamlAdminServiceResult>((resolve) => {
      const req = httpsRequest({
        protocol: "https:",
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname + url.search,
        method,
        cert,
        key,
        ca,
        rejectUnauthorized: true,
        servername: url.hostname,
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          "Accept": "application/json",
          ...(payload ? {
            "Content-Type": "application/json",
            "Content-Length": String(payload.byteLength),
          } : {}),
          "Connection": "close",
        },
      }, (response) => {
        void readResponse(response).then((value) => {
          resolve({ ok: true, status: response.statusCode ?? 502, body: value });
        }).catch(() => resolve({
          ok: false, status: 503, error: "SAML_ADMIN_SERVICE_UNAVAILABLE",
        }));
      });
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", () => resolve({
        ok: false, status: 503, error: "SAML_ADMIN_SERVICE_UNAVAILABLE",
      }));
      if (payload) req.write(payload);
      req.end();
    });
  } catch {
    return { ok: false, status: 503, error: "SAML_ADMIN_SERVICE_UNAVAILABLE" };
  }
}
