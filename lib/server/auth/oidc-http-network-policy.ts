import { lookup as dnsLookup } from "node:dns/promises";

export interface OidcResolvedAddress {
  address: string;
  family: number;
}

function ipv4Number(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value * 256 + octet) >>> 0;
  }
  return value >>> 0;
}

function inIpv4Cidr(value: number, network: string, prefix: number): boolean {
  const base = ipv4Number(network);
  if (base === null) return true;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return ((value & mask) >>> 0) === ((base & mask) >>> 0);
}

function isPublicIpv4(address: string): boolean {
  const value = ipv4Number(address);
  if (value === null) return false;
  const denied: ReadonlyArray<readonly [string, number]> = [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10],
    ["127.0.0.0", 8],
    ["169.254.0.0", 16],
    ["172.16.0.0", 12],
    ["192.0.0.0", 24],
    ["192.0.2.0", 24],
    ["192.88.99.0", 24],
    ["192.168.0.0", 16],
    ["198.18.0.0", 15],
    ["198.51.100.0", 24],
    ["203.0.113.0", 24],
    ["224.0.0.0", 4],
    ["240.0.0.0", 4],
  ];
  return !denied.some(([network, prefix]) => inIpv4Cidr(value, network, prefix));
}

function ipv6Number(address: string): bigint | null {
  if (address.includes("%")) return null;
  let input = address.toLowerCase();

  if (input.includes(".")) {
    const splitAt = input.lastIndexOf(":");
    if (splitAt < 0) return null;
    const ipv4 = ipv4Number(input.slice(splitAt + 1));
    if (ipv4 === null) return null;
    const high = ((ipv4 >>> 16) & 0xffff).toString(16);
    const low = (ipv4 & 0xffff).toString(16);
    input = input.slice(0, splitAt + 1) + high + ":" + low;
  }

  const halves = input.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const zeroCount = halves.length === 2 ? 8 - left.length - right.length : 0;
  if ((halves.length === 1 && left.length !== 8) ||
      (halves.length === 2 && zeroCount < 1)) return null;

  const parts = halves.length === 2
    ? [...left, ...Array(zeroCount).fill("0"), ...right]
    : left;
  if (parts.length !== 8 || parts.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return null;

  let value = 0n;
  for (const part of parts) value = (value << 16n) | BigInt(parseInt(part, 16));
  return value;
}

function inIpv6Cidr(value: bigint, network: bigint, prefix: number): boolean {
  const shift = BigInt(128 - prefix);
  return (value >> shift) === (network >> shift);
}

function isPublicIpv6(address: string): boolean {
  const value = ipv6Number(address);
  if (value === null) return false;

  // IPv4-mapped IPv6 must inherit the embedded IPv4 address policy.
  const mappedPrefix = BigInt("0x00000000000000000000ffff");
  if ((value >> 32n) === mappedPrefix) {
    const embedded = Number(value & 0xffffffffn) >>> 0;
    const octets = [
      (embedded >>> 24) & 255,
      (embedded >>> 16) & 255,
      (embedded >>> 8) & 255,
      embedded & 255,
    ];
    return isPublicIpv4(octets.join("."));
  }

  // Public IPv6 unicast is within 2000::/3. Deny special-purpose ranges
  // inside that allocation space as well as transition/documentation ranges.
  if ((value >> 125n) !== 1n) return false;
  const denied: ReadonlyArray<readonly [bigint, number]> = [
    [BigInt("0x20010000000000000000000000000000"), 23], // IETF protocol assignments
    [BigInt("0x20010db8000000000000000000000000"), 32], // Documentation
    [BigInt("0x20020000000000000000000000000000"), 16], // 6to4 transition
    [BigInt("0x3fff0000000000000000000000000000"), 20], // Documentation
  ];
  return !denied.some(([network, prefix]) => inIpv6Cidr(value, network, prefix));
}

/** True only for a syntactically valid globally routable unicast IP address. */
export function isPublicOidcAddress(address: string): boolean {
  if (typeof address !== "string") return false;
  if (address.includes("%")) return false;
  if (address.includes(":")) return isPublicIpv6(address);
  return isPublicIpv4(address);
}

/**
 * Rejects the entire DNS answer set if any member is non-public. This avoids
 * selecting a public answer from a mixed public/private split-horizon result.
 */
export function validateOidcResolvedAddresses(
  hostname: string,
  addresses: readonly OidcResolvedAddress[],
): OidcResolvedAddress[] {
  const normalized = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!normalized || normalized.endsWith(".localhost") || normalized === "localhost" ||
      normalized.endsWith(".local") || normalized.endsWith(".internal")) {
    throw new Error("OIDC_ENDPOINT_HOST_NOT_PUBLIC");
  }
  if (!addresses.length || addresses.some((entry) =>
    (entry.family !== 4 && entry.family !== 6) ||
    (entry.family === 4 ? !isPublicIpv4(entry.address) : !isPublicIpv6(entry.address))
  )) {
    throw new Error("OIDC_ENDPOINT_ADDRESS_NOT_PUBLIC");
  }
  return addresses.map((entry) => ({ address: entry.address, family: entry.family }));
}

export async function resolvePublicOidcHost(hostname: string): Promise<OidcResolvedAddress[]> {
  const normalized = hostname.replace(/^\[|\]$/g, "");
  const literalFamily = normalized.includes(":") ? 6 : normalized.includes(".") ? 4 : 0;
  const answers = literalFamily
    ? [{ address: normalized, family: literalFamily }]
    : await dnsLookup(normalized, { all: true, verbatim: true });
  return validateOidcResolvedAddresses(normalized, answers);
}
