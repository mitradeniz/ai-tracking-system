/** WebCrypto, typed here so core needs no DOM library, and the bytes the cloud protocol uses. Not exported from core. */

/** WebCrypto's key handle (the DOM's CryptoKey), declared here so this file needs no DOM library. */
export interface CryptoKeyLike {
  readonly type: string;
  readonly extractable: boolean;
  readonly algorithm: unknown;
  readonly usages: readonly string[];
}
export interface CryptoKeyPairLike {
  publicKey: CryptoKeyLike;
  privateKey: CryptoKeyLike;
}
/** A JWK as WebCrypto exports it (private keys have "d"). */
export interface JwkLike {
  kty?: string;
  crv?: string;
  x?: string;
  y?: string;
  d?: string;
}
export interface SubtleLike {
  generateKey(algorithm: unknown, extractable: boolean, usages: string[]): Promise<unknown>;
  importKey(format: "jwk", key: JwkLike, algorithm: unknown, extractable: boolean, usages: string[]): Promise<CryptoKeyLike>;
  importKey(format: "raw", key: ArrayBuffer, algorithm: unknown, extractable: boolean, usages: string[]): Promise<CryptoKeyLike>;
  exportKey(format: "jwk", key: CryptoKeyLike): Promise<JwkLike>;
  sign(algorithm: unknown, key: CryptoKeyLike, data: ArrayBuffer): Promise<ArrayBuffer>;
  verify(algorithm: unknown, key: CryptoKeyLike, signature: ArrayBuffer, data: ArrayBuffer): Promise<boolean>;
  digest(algorithm: string, data: ArrayBuffer): Promise<ArrayBuffer>;
  deriveBits(algorithm: unknown, key: CryptoKeyLike, length: number): Promise<ArrayBuffer>;
  encrypt(algorithm: unknown, key: CryptoKeyLike, data: ArrayBuffer): Promise<ArrayBuffer>;
  decrypt(algorithm: unknown, key: CryptoKeyLike, data: ArrayBuffer): Promise<ArrayBuffer>;
}
interface CryptoLike {
  subtle?: SubtleLike;
  getRandomValues<T extends Uint8Array>(array: T): T;
}
const webcrypto = (): CryptoLike => {
  const c = (globalThis as unknown as { crypto?: CryptoLike }).crypto;
  if (!c?.subtle) throw new Error("WebCrypto is not available here.");
  return c;
};
export const subtle = (): SubtleLike => webcrypto().subtle!;

export const B64URL = /^[A-Za-z0-9_-]*$/;

export function toBase64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Whether this is base64url, in the one spelling its bytes have: the last character can hold bits that are
 * no part of them, and those are 0.
 */
export function isBase64url(text: unknown): text is string {
  if (typeof text !== "string" || !B64URL.test(text)) return false;
  const rest = text.length % 4;
  return rest === 0 || (rest === 2 && /[AQgw]$/.test(text)) || (rest === 3 && /[AEIMQUYcgkosw048]$/.test(text));
}

export function fromBase64url(text: string): Uint8Array {
  if (!isBase64url(text)) throw new Error("Not base64url.");
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export const utf8 = (s: string) => new TextEncoder().encode(s);

/** A copy backed by a plain ArrayBuffer, as WebCrypto's typings want. */
export const buf = (bytes: Uint8Array): ArrayBuffer => {
  const out = new ArrayBuffer(bytes.length);
  new Uint8Array(out).set(bytes);
  return out;
};

export function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  webcrypto().getRandomValues(b);
  return b;
}
