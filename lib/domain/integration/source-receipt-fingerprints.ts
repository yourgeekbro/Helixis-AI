/**
 * Canonical SHA-256 fingerprints for source receipt and import-event envelopes.
 *
 * Kept separate from the PostgreSQL adapter so domain evaluators and tests can
 * verify persisted evidence without depending on database implementation code.
 */
import { createHash } from "node:crypto";
import type { ImportEvent, NormalizedSourceReceipt } from "./source-receipts";

function canonical(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return "[" + value.map(canonical).join(",") + "]";
  }
  const record = value as Record<string, unknown>;
  return "{" + Object.keys(record).sort().map((key) =>
    JSON.stringify(key) + ":" + canonical(record[key])).join(",") + "}";
}

function fingerprint(value: Record<string, unknown>, field: string): string {
  const envelope = { ...value };
  delete envelope[field];
  return "sha256:" + createHash("sha256")
    .update(canonical(envelope), "utf8")
    .digest("hex");
}

/** Fingerprint all receipt metadata except its self-referential fingerprint field. */
export function sourceReceiptFingerprint(receipt: NormalizedSourceReceipt): string {
  return fingerprint(receipt as unknown as Record<string, unknown>, "receiptFingerprint");
}

/** Fingerprint all event metadata except its self-referential fingerprint field. */
export function importEventFingerprint(event: ImportEvent): string {
  return fingerprint(event as unknown as Record<string, unknown>, "eventFingerprint");
}
