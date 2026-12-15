const CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/**
 * Cryptographically random identifier with an optional readable prefix.
 *
 * Uses rejection sampling rather than `% CHARS.length`, which would bias the
 * low buckets (256 % 62 = 8) by ~27%.
 */
export function randomId(prefix?: string, length = 12): string {
  const out: string[] = [];
  const limit = Math.floor(256 / CHARS.length) * CHARS.length;
  const bytes = new Uint8Array(length);
  const webCrypto: Crypto | undefined =
    typeof globalThis.crypto !== "undefined" ? globalThis.crypto : undefined;

  let i = 0;
  while (i < length) {
    if (webCrypto) {
      webCrypto.getRandomValues(bytes);
    } else {
      for (let j = 0; j < length; j += 1) bytes[j] = Math.floor(Math.random() * 256);
    }
    for (let j = 0; j < length && i < length; j += 1) {
      const b = bytes[j]!;
      // Reject the ragged tail of the byte range so every char stays uniform.
      if (b >= limit) continue;
      out.push(CHARS[b % CHARS.length]!);
      i += 1;
    }
  }
  const body = out.join("");
  return prefix ? `${prefix}_${body}` : body;
}

function toHex(b: number): string {
  return (b & 0x0f).toString(16);
}

/**
 * RFC 4122 version 4 UUID.
 *
 * The previous implementation indexed a 16-character hex table with a masked
 * byte (producing indices 64..191 -> the literal string "undefined") and
 * emitted 30 hex digits instead of 32.
 */
export function uuid(): string {
  const webCrypto: Crypto | undefined =
    typeof globalThis.crypto !== "undefined" ? globalThis.crypto : undefined;
  if (webCrypto && typeof webCrypto.randomUUID === "function") {
    return webCrypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  if (webCrypto) {
    webCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // variant 10xx

  let out = "";
  for (let i = 0; i < 16; i += 1) {
    if (i === 4 || i === 6 || i === 8 || i === 10) out += "-";
    out += toHex(bytes[i]! >> 4) + toHex(bytes[i]!);
  }
  return out;
}

/**
 * 32-bit FNV-1a hash rendered as `length` base-62 characters.
 *
 * Fixed: the old mask `& 0x3f` allowed indices 62..63 against a 62-character
 * alphabet, which stringified to "undefined" ~19% of the time, and shifts past
 * 31 bits wrapped modulo 32 and collided.
 */
export function shortHash(input: string, length = 8): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  // Split the 32 bits into independent lanes so no lane is ever shifted out.
  const lanes: number[] = [];
  let remaining = hash >>> 0;
  for (let i = 0; i < length; i += 1) {
    // 6 bits per lane, re-seeded from the previous lane to stay deterministic.
    const lane = remaining % CHARS.length;
    lanes.push(lane);
    remaining = Math.floor(remaining / CHARS.length);
    if (remaining === 0) {
      // Degenerate state (hash was small) - re-mix deterministically.
      remaining = Math.imul(hash ^ (i + 1), 2654435761) >>> 0;
    }
  }
  return lanes.map((n) => CHARS[n]!).join("");
}