/** Parse only a small UTF-8 JSON request; Content-Length is not trusted as a bound. */
export type BoundedJsonResult =
  | { ok: true; value: unknown }
  | { ok: false; error: "JSON_REQUIRED" | "REQUEST_TOO_LARGE" | "REQUEST_INVALID"; status: 400 | 413 | 415 };

export async function readBoundedJson(request: Request, maxBytes = 4096): Promise<BoundedJsonResult> {
  const invalid = { ok: false, error: "REQUEST_INVALID", status: 400 } as const;
  const tooLarge = { ok: false, error: "REQUEST_TOO_LARGE", status: 413 } as const;
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return { ok: false, error: "JSON_REQUIRED", status: 415 };
  }
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength)) return invalid;
    if (Number(declaredLength) > maxBytes) return tooLarge;
  }
  if (!request.body) return invalid;
  const buffer = new Uint8Array(maxBytes);
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try { reader = request.body.getReader(); } catch { return invalid; }
  let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if (part.value.byteLength > maxBytes - length) {
        // Do not mutate borrowed request stream bytes or wait for untrusted
        // producers to acknowledge cancellation.
        void reader.cancel().catch(() => {});
        return tooLarge;
      }
      buffer.set(part.value, length);
      length += part.value.byteLength;
    }
    const json = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, length));
    return { ok: true, value: JSON.parse(json) };
  } catch {
    return invalid;
  } finally {
    buffer.fill(0);
    reader.releaseLock();
  }
}
