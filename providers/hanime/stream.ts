import { ProviderContext, Stream, TextTracks } from "../types";
import {
  extractSlug,
  HENTAITV_BASE,
  HSTREAM_BASE,
  resolveBaseUrl,
  searchHentaiTv,
} from "./hanimeApi";

const INSECURE_SECRET = "htv-insecure-handshake-v1";
const INSECURE_AAD = "htv-insecure-v1";

// ============================================================================
// Pure-JS UTF-8, Base64URL, SHA-256 & AES-256-GCM (Hermes / JSC / Sandbox safe)
// ============================================================================

function utf8Encode(str: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(str);
  }
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const c2 = str.charCodeAt(++i);
      const cp = 0x10000 + ((c & 0x3ff) << 10) + (c2 & 0x3ff);
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return new Uint8Array(out);
}

function utf8Decode(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") {
    return new TextDecoder().decode(bytes);
  }
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if (b0 < 0xe0) {
      const b1 = bytes[i++] & 0x3f;
      out += String.fromCharCode(((b0 & 0x1f) << 6) | b1);
    } else if (b0 < 0xf0) {
      const b1 = bytes[i++] & 0x3f;
      const b2 = bytes[i++] & 0x3f;
      out += String.fromCharCode(((b0 & 0x0f) << 12) | (b1 << 6) | b2);
    } else {
      const b1 = bytes[i++] & 0x3f;
      const b2 = bytes[i++] & 0x3f;
      const b3 = bytes[i++] & 0x3f;
      const cp = ((b0 & 0x07) << 18) | (b1 << 12) | (b2 << 6) | b3 - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

const B64_CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function toBase64Url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let res = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    res += B64_CHARS[(triplet >> 18) & 63];
    res += B64_CHARS[(triplet >> 12) & 63];
    if (i + 1 < bytes.length) res += B64_CHARS[(triplet >> 6) & 63];
    if (i + 2 < bytes.length) res += B64_CHARS[triplet & 63];
  }
  return res.replace(/\+/g, "-").replace(/\//g, "_");
}

function fromBase64Url(str: string): Uint8Array {
  const clean = str.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i]);
    const c1 = B64_CHARS.indexOf(clean[i + 1]);
    const c2 = i + 2 < clean.length ? B64_CHARS.indexOf(clean[i + 2]) : -1;
    const c3 = i + 3 < clean.length ? B64_CHARS.indexOf(clean[i + 3]) : -1;
    out.push((c0 << 2) | (c1 >> 4));
    if (c2 !== -1) out.push(((c1 & 15) << 4) | (c2 >> 2));
    if (c3 !== -1) out.push(((c2 & 3) << 6) | c3);
  }
  return new Uint8Array(out);
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256BytesPure(msg: Uint8Array): Uint8Array {
  const bitLen = msg.length * 8;
  const padLen = ((msg.length + 8) >> 6) * 64 + 64;
  const padded = new Uint8Array(padLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(padLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < padLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

async function sha256Hex(str: string): Promise<string> {
  const msg = utf8Encode(str);
  if (typeof crypto !== "undefined" && crypto.subtle) {
    try {
      const buf = await crypto.subtle.digest("SHA-256", msg as any);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch {}
  }
  const digest = sha256BytesPure(msg);
  let hex = "";
  for (let i = 0; i < digest.length; i++) {
    hex += digest[i].toString(16).padStart(2, "0");
  }
  return hex;
}

// Pure-JS AES-256 + GCM
const AES_SBOX = new Uint8Array([
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
  0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
  0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
  0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
  0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
  0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
  0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
  0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
  0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
  0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
  0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
  0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
  0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
  0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
  0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
]);

const AES_RCON = new Uint8Array([0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40]);

function xtime(a: number): number {
  return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff;
}

function aes256ExpandKey(key: Uint8Array): Uint8Array {
  const rk = new Uint8Array(240);
  rk.set(key);
  let bytes = 32;
  let rconIdx = 0;
  while (bytes < 240) {
    let t0 = rk[bytes - 4];
    let t1 = rk[bytes - 3];
    let t2 = rk[bytes - 2];
    let t3 = rk[bytes - 1];
    if (bytes % 32 === 0) {
      const nt0 = AES_SBOX[t1] ^ AES_RCON[rconIdx++];
      t1 = AES_SBOX[t2];
      t2 = AES_SBOX[t3];
      t3 = AES_SBOX[t0];
      t0 = nt0;
    } else if (bytes % 32 === 16) {
      t0 = AES_SBOX[t0];
      t1 = AES_SBOX[t1];
      t2 = AES_SBOX[t2];
      t3 = AES_SBOX[t3];
    }
    rk[bytes] = rk[bytes - 32] ^ t0;
    rk[bytes + 1] = rk[bytes - 31] ^ t1;
    rk[bytes + 2] = rk[bytes - 30] ^ t2;
    rk[bytes + 3] = rk[bytes - 29] ^ t3;
    bytes += 4;
  }
  return rk;
}

function aes256EncryptBlock(block: Uint8Array, rk: Uint8Array): Uint8Array {
  const s = new Uint8Array(block);
  for (let i = 0; i < 16; i++) s[i] ^= rk[i];

  for (let round = 1; round <= 14; round++) {
    // SubBytes
    for (let i = 0; i < 16; i++) s[i] = AES_SBOX[s[i]];
    // ShiftRows
    let t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
    t = s[2]; s[2] = s[10]; s[10] = t;
    t = s[6]; s[6] = s[14]; s[14] = t;
    t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;
    // MixColumns (skip in round 14)
    if (round < 14) {
      for (let c = 0; c < 16; c += 4) {
        const a0 = s[c], a1 = s[c + 1], a2 = s[c + 2], a3 = s[c + 3];
        const xorAll = a0 ^ a1 ^ a2 ^ a3;
        s[c] = a0 ^ xorAll ^ xtime(a0 ^ a1);
        s[c + 1] = a1 ^ xorAll ^ xtime(a1 ^ a2);
        s[c + 2] = a2 ^ xorAll ^ xtime(a2 ^ a3);
        s[c + 3] = a3 ^ xorAll ^ xtime(a3 ^ a0);
      }
    }
    const rOff = round * 16;
    for (let i = 0; i < 16; i++) s[i] ^= rk[rOff + i];
  }
  return s;
}

function gfMul128(x: Uint8Array, y: Uint8Array): Uint8Array {
  const z = new Uint8Array(16);
  const v = new Uint8Array(y);
  for (let i = 0; i < 128; i++) {
    if ((x[i >> 3] >> (7 - (i & 7))) & 1) {
      for (let j = 0; j < 16; j++) z[j] ^= v[j];
    }
    const lsb = v[15] & 1;
    for (let j = 15; j > 0; j--) {
      v[j] = (v[j] >> 1) | ((v[j - 1] & 1) << 7);
    }
    v[0] >>= 1;
    if (lsb) v[0] ^= 0xe1;
  }
  return z;
}

function ghash(h: Uint8Array, aad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  let y = new Uint8Array(16);
  const feed = (buf: Uint8Array) => {
    for (let i = 0; i < buf.length; i += 16) {
      const block = new Uint8Array(16);
      block.set(buf.subarray(i, Math.min(i + 16, buf.length)));
      for (let j = 0; j < 16; j++) y[j] ^= block[j];
      y = gfMul128(y, h);
    }
  };
  feed(aad);
  feed(ciphertext);
  const lenBlock = new Uint8Array(16);
  const view = new DataView(lenBlock.buffer);
  view.setUint32(4, (aad.length * 8) >>> 0, false);
  view.setUint32(12, (ciphertext.length * 8) >>> 0, false);
  for (let j = 0; j < 16; j++) y[j] ^= lenBlock[j];
  return gfMul128(y, h);
}

function gcmCtrCrypt(rk: Uint8Array, j0: Uint8Array, input: Uint8Array): Uint8Array {
  const out = new Uint8Array(input.length);
  const cb = new Uint8Array(j0);
  for (let offset = 0; offset < input.length; offset += 16) {
    // Increment rightmost 32 bits
    let carry = 1;
    for (let k = 15; k >= 12 && carry; k--) {
      const sum = cb[k] + carry;
      cb[k] = sum & 0xff;
      carry = sum >> 8;
    }
    const ks = aes256EncryptBlock(cb, rk);
    const len = Math.min(16, input.length - offset);
    for (let i = 0; i < len; i++) {
      out[offset + i] = input[offset + i] ^ ks[i];
    }
  }
  return out;
}

function randomBytes12(): Uint8Array {
  const iv = new Uint8Array(12);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(iv);
    return iv;
  }
  for (let i = 0; i < 12; i++) {
    iv[i] = Math.floor(Math.random() * 256);
  }
  return iv;
}

function gcmEncryptPure(
  plaintext: Uint8Array,
  rawKey: Uint8Array,
  iv: Uint8Array,
  aad: Uint8Array
): { ciphertext: Uint8Array; tag: Uint8Array } {
  const rk = aes256ExpandKey(rawKey);
  const h = aes256EncryptBlock(new Uint8Array(16), rk);
  const j0 = new Uint8Array(16);
  j0.set(iv);
  j0[15] = 1;
  const ciphertext = gcmCtrCrypt(rk, j0, plaintext);
  const s = ghash(h, aad, ciphertext);
  const ej0 = aes256EncryptBlock(j0, rk);
  const tag = new Uint8Array(16);
  for (let i = 0; i < 16; i++) tag[i] = s[i] ^ ej0[i];
  return { ciphertext, tag };
}

function gcmDecryptPure(
  ciphertext: Uint8Array,
  tag: Uint8Array,
  rawKey: Uint8Array,
  iv: Uint8Array,
  aad: Uint8Array
): Uint8Array {
  const rk = aes256ExpandKey(rawKey);
  const h = aes256EncryptBlock(new Uint8Array(16), rk);
  const j0 = new Uint8Array(16);
  j0.set(iv);
  j0[15] = 1;
  const s = ghash(h, aad, ciphertext);
  const ej0 = aes256EncryptBlock(j0, rk);
  let diff = 0;
  for (let i = 0; i < 16; i++) diff |= (s[i] ^ ej0[i]) ^ tag[i];
  if (diff !== 0) {
    throw new Error("AES-GCM authentication tag mismatch");
  }
  return gcmCtrCrypt(rk, j0, ciphertext);
}

async function encryptPayload(
  payloadStr: string,
  keyStr: string,
  aadStr: string
): Promise<{ iv: string; tag: string; data: string }> {
  const keyBytes = utf8Encode(keyStr);
  const aadBytes = utf8Encode(aadStr);
  const plainBytes = utf8Encode(payloadStr);
  const iv = randomBytes12();

  if (typeof crypto !== "undefined" && crypto.subtle) {
    try {
      const rawKey = await crypto.subtle.digest("SHA-256", keyBytes as any);
      const encKey = await crypto.subtle.importKey(
        "raw",
        rawKey,
        { name: "AES-GCM" },
        false,
        ["encrypt"]
      );
      const enc = await crypto.subtle.encrypt(
        {
          name: "AES-GCM",
          iv: iv as any,
          additionalData: aadBytes as any,
          tagLength: 128,
        },
        encKey,
        plainBytes as any
      );
      const encBytes = new Uint8Array(enc);
      return {
        iv: toBase64Url(iv),
        tag: toBase64Url(encBytes.slice(-16)),
        data: toBase64Url(encBytes.slice(0, -16)),
      };
    } catch {}
  }

  const rawKey = sha256BytesPure(keyBytes);
  const { ciphertext, tag } = gcmEncryptPure(plainBytes, rawKey, iv, aadBytes);
  return {
    iv: toBase64Url(iv),
    tag: toBase64Url(tag),
    data: toBase64Url(ciphertext),
  };
}

async function decryptToken(
  xToken: string,
  keyStr: string,
  aadStr: string
): Promise<any> {
  const parsedEnv = JSON.parse(utf8Decode(fromBase64Url(xToken)));
  const iv = fromBase64Url(parsedEnv.iv);
  const data = fromBase64Url(parsedEnv.data);
  const tag = fromBase64Url(parsedEnv.tag);
  const keyBytes = utf8Encode(keyStr);
  const aadBytes = utf8Encode(aadStr);

  if (typeof crypto !== "undefined" && crypto.subtle) {
    try {
      const rawKey = await crypto.subtle.digest("SHA-256", keyBytes as any);
      const decKey = await crypto.subtle.importKey(
        "raw",
        rawKey,
        { name: "AES-GCM" },
        false,
        ["decrypt"]
      );
      const combined = new Uint8Array(data.length + tag.length);
      combined.set(data, 0);
      combined.set(tag, data.length);
      const dec = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: iv as any,
          additionalData: aadBytes as any,
          tagLength: 128,
        },
        decKey,
        combined
      );
      return JSON.parse(utf8Decode(new Uint8Array(dec)));
    } catch {}
  }

  const rawKey = sha256BytesPure(keyBytes);
  const dec = gcmDecryptPure(data, tag, rawKey, iv, aadBytes);
  return JSON.parse(utf8Decode(dec));
}

// ============================================================================
// Cookie & Stream Helpers
// ============================================================================

function splitSetCookieHeader(raw: string | string[] | undefined): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(String);
  // Split comma-joined Set-Cookie headers without breaking expires=Day, DD Mon YYYY
  return String(raw).split(/,(?=\s*[A-Za-z0-9_.-]+=)/);
}

function extractCookiesAndXsrf(headers: any): { cookieHeader: string; xsrf: string } {
  const rawSetCookie = headers?.["set-cookie"] || headers?.["Set-Cookie"];
  const list = splitSetCookieHeader(rawSetCookie);
  const pairs = list
    .map((c) => String(c).split(";")[0].trim())
    .filter((p) => p.includes("="));
  const cookieHeader = pairs.join("; ");
  const xsrfMatch = cookieHeader.match(/XSRF-TOKEN=([^;]+)/);
  const xsrf = xsrfMatch ? decodeURIComponent(xsrfMatch[1]) : "";
  return { cookieHeader, xsrf };
}

async function executeDirectHandshake(
  baseUrl: string,
  slug: string,
  providerContext: ProviderContext,
  signal?: AbortSignal
): Promise<Stream[]> {
  const time = Math.floor(Date.now() / 1000);
  const origin = baseUrl;
  const sigRaw = `${time},Xkdi29,${origin},mn2,${time}`;
  const sig = await sha256Hex(sigRaw);
  const ua =
    providerContext.commonHeaders?.["User-Agent"] ||
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

  const csrfRes = await providerContext.axios.get("https://ct.hanime.tv/csrf-token", {
    headers: {
      ...providerContext.commonHeaders,
      "User-Agent": ua,
      Referer: `${baseUrl}/`,
      Origin: origin,
    },
    timeout: 6000,
    signal,
  });
  const csrf = csrfRes.data?.csrf_token;
  if (!csrf) throw new Error("Could not acquire csrf_token");

  const { cookieHeader } = extractCookiesAndXsrf(csrfRes.headers);

  const payload = {
    timestamp_unix: time,
    directive: "htv_player_handshake",
    slug,
  };
  const env = await encryptPayload(
    JSON.stringify(payload),
    INSECURE_SECRET,
    INSECURE_AAD
  );
  const token = toBase64Url(
    utf8Encode(JSON.stringify({ v: 1, alg: "AES-256-GCM", ...env }))
  );

  const hsHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": ua,
    Origin: origin,
    Referer: `${baseUrl}/videos/hentai/${slug}`,
    "x-signature-version": "web2",
    "x-signature": sig,
    "x-time": String(time),
    "x-csrf-token": csrf,
  };
  if (cookieHeader) {
    hsHeaders["Cookie"] = cookieHeader;
  }

  const hsRes = await providerContext.axios.post(
    "https://auth.hanime.tv/api/v11/handshake",
    { token, csrf_token: csrf },
    {
      headers: hsHeaders,
      timeout: 15000,
      signal,
    }
  );

  const xToken =
    hsRes.headers?.["x-token"] ||
    hsRes.headers?.["X-Token"] ||
    (typeof hsRes.headers?.get === "function" ? hsRes.headers.get("x-token") : undefined);

  if (!xToken) {
    throw new Error(`Handshake failed with status: ${hsRes.status}`);
  }

  const data = await decryptToken(xToken, INSECURE_SECRET, INSECURE_AAD);
  const sources = (data && data.sources) || [];
  const streams: Stream[] = [];

  for (const item of sources) {
    if (!item || !item.src || item.src.length === 0) continue;
    const hlsUrl = item.src.startsWith("http") ? item.src : `${baseUrl}${item.src}`;
    const qLabel = item.label || (item.height ? `${item.height}p` : "720p");
    streams.push({
      server: `Hanime CDN (${qLabel})`,
      link: hlsUrl,
      type: hlsUrl.includes(".mp4") ? "mp4" : "m3u8",
      quality: qLabel,
      headers: {
        Referer: `${baseUrl}/`,
        Origin: baseUrl,
      },
    });
  }

  return streams;
}

function parseSlugForQuery(slug: string): { baseSlug: string; query: string; epNum: number } {
  const epMatch = slug.match(/(?:-episode-|-ep-|-)(\d+)$/i);
  const epNum = epMatch ? parseInt(epMatch[1], 10) : 1;
  const baseSlug = slug
    .replace(/(?:-episode-|-ep-|-)(\d+)$/i, "")
    .replace(/(?:-season-\d+|-the-animation|-ova)$/i, "")
    .trim();
  const query = baseSlug.replace(/-/g, " ").trim();
  return { baseSlug, query, epNum };
}

async function resolveHstreamEpisodePage(
  pageUrl: string,
  providerContext: ProviderContext,
  signal?: AbortSignal
): Promise<Stream[]> {
  const ua =
    providerContext.commonHeaders?.["User-Agent"] ||
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

  const pageRes = await providerContext.axios.get(pageUrl, {
    headers: {
      ...providerContext.commonHeaders,
      "User-Agent": ua,
      Referer: `${HSTREAM_BASE}/`,
    },
    timeout: 15000,
    signal,
    validateStatus: (s: number) => s < 500,
  });

  if (pageRes.status !== 200 || typeof pageRes.data !== "string") {
    return [];
  }

  const $ = providerContext.cheerio.load(pageRes.data);
  const episodeId = $("#e_id").attr("value") || "";
  if (!episodeId) return [];

  const { cookieHeader, xsrf: cookieXsrf } = extractCookiesAndXsrf(pageRes.headers);
  const metaCsrf = $("meta[name='csrf-token']").attr("content") || "";
  const xsrf = cookieXsrf || metaCsrf;
  if (!xsrf) return [];

  const apiHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "X-XSRF-TOKEN": xsrf,
    "X-CSRF-TOKEN": metaCsrf || xsrf,
    Referer: pageUrl,
    Origin: HSTREAM_BASE,
    "User-Agent": ua,
  };
  if (cookieHeader) {
    apiHeaders["Cookie"] = cookieHeader;
  }

  const apiRes = await providerContext.axios.post(
    `${HSTREAM_BASE}/player/api`,
    { episode_id: String(episodeId) },
    {
      headers: apiHeaders,
      timeout: 15000,
      signal,
    }
  );

  const data = apiRes?.data;
  const streamUrl = data?.stream_url;
  const domains: string[] = [
    ...(Array.isArray(data?.stream_domains) ? data.stream_domains : []),
    ...(Array.isArray(data?.asia_stream_domains) ? data.asia_stream_domains : []),
  ];
  if (!streamUrl || domains.length === 0) return [];

  const domain = domains[0].replace(/\/+$/, "");
  const subtitles: TextTracks = [
    {
      title: "English",
      language: "en",
      type: "text/x-ssa" as any,
      uri: `${domain}/${streamUrl}/eng.ass`,
    },
  ];
  const headers = {
    Referer: `${HSTREAM_BASE}/`,
    Origin: HSTREAM_BASE,
  };

  const streams: Stream[] = [
    {
      server: "HStream MP4 (720p)",
      link: `${domain}/${streamUrl}/x264.720p.mp4`,
      type: "mp4",
      quality: "720p",
      headers,
      subtitles,
    },
    {
      server: "HStream DASH (1080p)",
      link: `${domain}/${streamUrl}/1080/manifest.mpd`,
      type: "mpd",
      quality: "1080p",
      headers,
      subtitles,
    },
    {
      server: "HStream DASH (720p)",
      link: `${domain}/${streamUrl}/720/manifest.mpd`,
      type: "mpd",
      quality: "720p",
      headers,
      subtitles,
    },
  ];

  if (domains.length > 1) {
    const mirror = domains[1].replace(/\/+$/, "");
    streams.push({
      server: "HStream Mirror MP4 (720p)",
      link: `${mirror}/${streamUrl}/x264.720p.mp4`,
      type: "mp4",
      quality: "720p",
      headers,
      subtitles,
    });
  }

  return streams;
}

async function fetchFromHstream(
  slug: string,
  providerContext: ProviderContext,
  signal?: AbortSignal
): Promise<Stream[]> {
  const { baseSlug, query, epNum } = parseSlugForQuery(slug);
  if (!baseSlug) return [];

  // 1. Try direct candidate URLs first
  const candidates = [`${HSTREAM_BASE}/hentai/${baseSlug}-${epNum}`];
  if (slug !== `${baseSlug}-${epNum}`) {
    candidates.push(`${HSTREAM_BASE}/hentai/${slug}`);
  }
  for (const cand of candidates) {
    try {
      const direct = await resolveHstreamEpisodePage(cand, providerContext, signal);
      if (direct.length > 0) return direct;
    } catch {}
  }

  // 2. Search hstream.moe
  const ua =
    providerContext.commonHeaders?.["User-Agent"] ||
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

  const words = query.split(/\s+/).filter(Boolean);
  const searchQueries = [query];
  if (words.length > 2) searchQueries.push(words.slice(0, 2).join(" "));

  for (const q of searchQueries) {
    try {
      const searchUrl = `${HSTREAM_BASE}/search?search=${encodeURIComponent(q)}`;
      const res = await providerContext.axios.get(searchUrl, {
        headers: { "User-Agent": ua, Referer: `${HSTREAM_BASE}/` },
        timeout: 15000,
        signal,
      });
      const $ = providerContext.cheerio.load(res.data);
      const links: string[] = [];
      $("a[href*='/hentai/']").each((_: number, el: any) => {
        const href = $(el).attr("href") || "";
        if (/\/hentai\/[a-z0-9-]+-\d+$/i.test(href)) {
          const full = href.startsWith("http") ? href : `${HSTREAM_BASE}${href}`;
          if (!links.includes(full)) links.push(full);
        }
      });

      if (links.length === 0) continue;

      const targetEpSuffix = `-${epNum}`;
      const scored = links.map((href) => {
        let score = 0;
        if (href.endsWith(targetEpSuffix)) score += 100;
        const lower = href.toLowerCase();
        for (const w of words) {
          if (w.length >= 3 && lower.includes(w)) score += 10;
        }
        return { href, score };
      });
      scored.sort((a, b) => b.score - a.score);

      const streams = await resolveHstreamEpisodePage(
        scored[0].href,
        providerContext,
        signal
      );
      if (streams.length > 0) return streams;
    } catch (e: any) {
      if (e.name === "CanceledError" || e.name === "AbortError") throw e;
    }
  }

  return [];
}

function sortStreams(streams: Stream[], isDownload?: boolean, preferredQuality?: string): Stream[] {
  const prefQ = parseInt(String(preferredQuality || "1080").replace(/[^0-9]/g, ""), 10) || 1080;
  return [...streams].sort((a, b) => {
    if (isDownload) {
      const aMp4 = a.type === "mp4" ? 1 : 0;
      const bMp4 = b.type === "mp4" ? 1 : 0;
      if (aMp4 !== bMp4) return bMp4 - aMp4;
    }
    const qA = parseInt(String(a.quality || "0").replace(/[^0-9]/g, ""), 10) || 0;
    const qB = parseInt(String(b.quality || "0").replace(/[^0-9]/g, ""), 10) || 0;
    if (qA === prefQ && qB !== prefQ) return -1;
    if (qB === prefQ && qA !== prefQ) return 1;
    return qB - qA;
  });
}

function buildWebViewCaptureScript(refererOrigin: string, serverLabel: string): string {
  return `
    (function() {
      if (window.__htvHooked) return true;
      window.__htvHooked = true;
      var sent = false;
      function postStreams(list) {
        if (sent || !list || !list.length) return;
        sent = true;
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ __waf: true, data: list }));
        }
      }
      function matchStreamUrl(url) {
        if (!url || typeof url !== "string") return null;
        if (url.indexOf(".m3u8") !== -1) return "m3u8";
        if (url.indexOf(".mpd") !== -1) return "mpd";
        if (url.indexOf(".mp4") !== -1 && url.indexOf("http") === 0) return "mp4";
        return null;
      }

      if (window.location.pathname.indexOf("/v/") === 0) {
        var redirectTimer = setInterval(function() {
          try {
            var li = document.querySelector(".servers ul li[data-id]");
            var did = li && li.getAttribute("data-id");
            if (did) {
              clearInterval(redirectTimer);
              window.location.replace(did);
            }
          } catch (e) {}
        }, 300);
      }

      var origFetch = window.fetch;
      if (origFetch) {
        window.fetch = async function() {
          var url = "";
          try { url = String(arguments[0] && arguments[0].url ? arguments[0].url : arguments[0]); } catch (e) {}
          var t = matchStreamUrl(url);
          if (t) {
            postStreams([{ server: "${serverLabel}", link: url, type: t, headers: { "Referer": "${refererOrigin}/", "Origin": "${refererOrigin}" } }]);
          }
          var res = await origFetch.apply(this, arguments);
          try {
            if (!sent && url.indexOf("get-video-url") !== -1 && res && res.clone) {
              res.clone().json().then(function(j) {
                if (j && j.url && String(j.url).indexOf("http") === 0) {
                  var jt = matchStreamUrl(j.url) || "mp4";
                  postStreams([{ server: "${serverLabel}", link: j.url, type: jt, headers: { "Referer": "${refererOrigin}/", "Origin": "${refererOrigin}" } }]);
                }
              }).catch(function() {});
            }
          } catch (e) {}
          return res;
        };
      }

      var origOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function(method, url) {
        try {
          var t = matchStreamUrl(String(url));
          if (t) {
            postStreams([{ server: "${serverLabel}", link: String(url), type: t, headers: { "Referer": "${refererOrigin}/", "Origin": "${refererOrigin}" } }]);
          }
        } catch (e) {}
        return origOpen.apply(this, arguments);
      };

      var timer = setInterval(function() {
        if (sent) { clearInterval(timer); return; }
        try {
          // 1. Check nhplayer globals directly (bypasses VAST pre-roll ad)
          var directUrl =
            (typeof window.videoReady === "string" && window.videoReady) ||
            (window._pC && window._pC.result && window._pC.result.url) ||
            "";
          if (directUrl && directUrl.indexOf("http") === 0) {
            postStreams([{
              server: "${serverLabel}",
              link: directUrl,
              type: matchStreamUrl(directUrl) || "mp4",
              headers: { "Referer": "${refererOrigin}/", "Origin": "${refererOrigin}" }
            }]);
            return;
          }

          // 2. Check JWPlayer playlist item
          if (typeof window.jwplayer === "function") {
            var jp = window.jwplayer("player");
            var item = jp && typeof jp.getPlaylistItem === "function" ? jp.getPlaylistItem(0) : null;
            var jfile = item && (item.file || (item.sources && item.sources[0] && item.sources[0].file));
            if (jfile && jfile.indexOf("http") === 0) {
              postStreams([{
                server: "${serverLabel}",
                link: jfile,
                type: matchStreamUrl(jfile) || "mp4",
                headers: { "Referer": "${refererOrigin}/", "Origin": "${refererOrigin}" }
              }]);
              return;
            }
          }

          // 3. Fallback: <video> element src
          var v = document.querySelector("video");
          var src = v && (v.currentSrc || v.src || (v.querySelector("source") && v.querySelector("source").src));
          if (src && src.indexOf("http") === 0 && src.indexOf("adtng") === -1) {
            postStreams([{
              server: "${serverLabel}",
              link: src,
              type: matchStreamUrl(src) || "mp4",
              headers: { "Referer": "${refererOrigin}/", "Origin": "${refererOrigin}" }
            }]);
          }
        } catch (e) {}
      }, 400);
    })();
    true;
  `;
}

async function resolveNhplayerEmbed(
  embedUrl: string,
  providerContext: ProviderContext,
  signal?: AbortSignal
): Promise<Stream[]> {
  if (!providerContext.openWebView) return [];
  const ua =
    providerContext.commonHeaders?.["User-Agent"] ||
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

  let targetPlayerUrl = embedUrl;
  let subtitles: TextTracks | undefined;

  try {
    const res = await providerContext.axios.get(embedUrl, {
      headers: {
        ...providerContext.commonHeaders,
        "User-Agent": ua,
        Referer: `${HENTAITV_BASE}/`,
      },
      timeout: 8000,
      signal,
    });
    if (typeof res?.data === "string") {
      const $ = providerContext.cheerio.load(res.data);
      const dataId = $(".servers ul li[data-id]").first().attr("data-id");
      if (dataId) {
        targetPlayerUrl = dataId.startsWith("http")
          ? dataId
          : `https://nhplayer.com${dataId.startsWith("/") ? "" : "/"}${dataId}`;
        const sMatch = dataId.match(/[?&]s=([^&]+)/);
        if (sMatch && sMatch[1]) {
          try {
            const subUri = utf8Decode(
              fromBase64Url(decodeURIComponent(sMatch[1]))
            );
            if (subUri.startsWith("http")) {
              subtitles = [
                {
                  title: "English",
                  language: "en",
                  type: "application/x-subrip",
                  uri: subUri,
                },
              ];
            }
          } catch {}
        }
      }
    }
  } catch (e: any) {
    if (e.name === "CanceledError" || e.name === "AbortError") throw e;
  }

  const result = await providerContext.openWebView(targetPlayerUrl, {
    title: "Loading Video Stream...",
    timeoutMs: 35000,
    injectedJavaScript: buildWebViewCaptureScript(
      "https://nhplayer.com",
      "Hentai.tv (1080p)"
    ),
  });

  let data = result?.data;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {}
  }
  if (Array.isArray(data) && data.length > 0) {
    return data
      .filter((s) => s && s.link)
      .map((s) => ({
        ...s,
        quality: s.quality || "1080p",
        ...(subtitles ? { subtitles } : {}),
      }));
  }
  return [];
}

const HENTAIMAMA_BASE = "https://hentaimama.io";

async function resolveHentaimamaEpisodePage(
  epUrl: string,
  providerContext: ProviderContext,
  signal?: AbortSignal
): Promise<Stream[]> {
  const ua =
    providerContext.commonHeaders?.["User-Agent"] ||
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

  const epRes = await providerContext.axios.get(epUrl, {
    headers: {
      ...providerContext.commonHeaders,
      "User-Agent": ua,
      Referer: `${HENTAIMAMA_BASE}/`,
    },
    timeout: 8000,
    signal,
  });
  if (typeof epRes?.data !== "string") return [];

  const html = epRes.data;
  const postMatch =
    html.match(/action:\s*['"]get_player_contents['"]\s*,\s*a:\s*['"](\d+)['"]/i) ||
    html.match(/shortlink['"]?\s+href=['"][^'"]*\?p=(\d+)['"]/i) ||
    html.match(/"wc_post_id":"(\d+)"/);
  const postId = postMatch?.[1];
  if (!postId) return [];

  const streams: Stream[] = [];
  const seenUrls = new Set<string>();

  for (const idx of [1, 2, 3]) {
    try {
      const ajaxRes = await providerContext.axios.post(
        `${HENTAIMAMA_BASE}/wp-admin/admin-ajax.php`,
        `action=get_player_contents&a=${encodeURIComponent(postId)}&i=${idx}`,
        {
          headers: {
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            "User-Agent": ua,
            Referer: epUrl,
            Origin: HENTAIMAMA_BASE,
          },
          timeout: 8000,
          signal,
        }
      );

      let arr = ajaxRes?.data;
      if (typeof arr === "string") {
        try {
          arr = JSON.parse(arr);
        } catch {}
      }
      const iframeHtml = Array.isArray(arr) ? arr[idx - 1] || arr[0] : "";
      if (typeof iframeHtml !== "string" || !iframeHtml) continue;

      const srcMatch = iframeHtml.match(/src=["']([^"']+)["']/i);
      if (!srcMatch?.[1]) continue;
      const embedUrl = srcMatch[1].replace(/&#038;|&amp;/g, "&");

      const embedRes = await providerContext.axios.get(embedUrl, {
        headers: {
          "User-Agent": ua,
          Referer: epUrl,
        },
        timeout: 8000,
        signal,
      });
      if (typeof embedRes?.data !== "string") continue;

      const videoMatches =
        embedRes.data.match(/https?:\\?\/\\?\/[^"'\s<>]+\.(?:mp4|m3u8)(?:\?[^"'\s<>]*)?/gi) ||
        [];
      for (const raw of videoMatches) {
        const cleanUrl = raw.replace(/\\\//g, "/");
        if (seenUrls.has(cleanUrl)) continue;
        seenUrls.add(cleanUrl);
        streams.push({
          server: `Hentaimama Server ${idx}`,
          link: cleanUrl,
          type: cleanUrl.includes(".m3u8") ? "m3u8" : "mp4",
          quality: "720p",
          headers: {
            Referer: `${HENTAIMAMA_BASE}/`,
            Origin: HENTAIMAMA_BASE,
          },
        });
      }
      if (streams.length > 0 && idx >= 2) break;
    } catch (e: any) {
      if (e.name === "CanceledError" || e.name === "AbortError") throw e;
    }
  }

  return streams;
}

async function fetchFromHentaimama(
  slug: string,
  providerContext: ProviderContext,
  signal?: AbortSignal
): Promise<Stream[]> {
  const { query, epNum } = parseSlugForQuery(slug);
  const words = (query || slug.replace(/-/g, " ")).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const ua =
    providerContext.commonHeaders?.["User-Agent"] ||
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

  const queries = [words.join(" ")];
  if (words.length > 2) queries.push(words.slice(0, 2).join(" "));
  if (words.length > 1) queries.push(words[0]);

  for (const q of queries) {
    try {
      const searchRes = await providerContext.axios.get(
        `${HENTAIMAMA_BASE}/?s=${encodeURIComponent(q)}`,
        {
          headers: {
            ...providerContext.commonHeaders,
            "User-Agent": ua,
            Referer: `${HENTAIMAMA_BASE}/`,
          },
          timeout: 8000,
          signal,
        }
      );
      if (typeof searchRes?.data !== "string") continue;

      const $ = providerContext.cheerio.load(searchRes.data);
      const showLinks: string[] = [];
      $("a[href*='/tvshows/']").each((_: number, el: any) => {
        const href = $(el).attr("href") || "";
        if (href.includes("/tvshows/") && !showLinks.includes(href)) {
          showLinks.push(href);
        }
      });
      if (showLinks.length === 0) continue;

      const scoredShows = showLinks.map((href) => {
        const lower = href.toLowerCase();
        let score = 0;
        for (const w of words) {
          if (w.length >= 2 && lower.includes(w.toLowerCase())) score += 10;
        }
        return { href, score };
      });
      scoredShows.sort((a, b) => b.score - a.score);

      const showRes = await providerContext.axios.get(scoredShows[0].href, {
        headers: {
          ...providerContext.commonHeaders,
          "User-Agent": ua,
          Referer: `${HENTAIMAMA_BASE}/`,
        },
        timeout: 8000,
        signal,
      });
      if (typeof showRes?.data !== "string") continue;

      const $show = providerContext.cheerio.load(showRes.data);
      const epLinks: string[] = [];
      $show("a[href*='/episodes/']").each((_: number, el: any) => {
        const href = $show(el).attr("href") || "";
        if (href.includes("/episodes/") && !epLinks.includes(href)) {
          epLinks.push(href);
        }
      });
      if (epLinks.length === 0) continue;

      const targetEp =
        epLinks.find((u) => new RegExp(`-episode-${epNum}/?$`, "i").test(u)) ||
        epLinks.find((u) => new RegExp(`-${epNum}/?$`, "i").test(u)) ||
        epLinks[0];

      const streams = await resolveHentaimamaEpisodePage(
        targetEp,
        providerContext,
        signal
      );
      if (streams.length > 0) return streams;
    } catch (e: any) {
      if (e.name === "CanceledError" || e.name === "AbortError") throw e;
    }
  }

  return [];
}

async function fetchFromHentaiTv(
  slug: string,
  providerContext: ProviderContext,
  signal?: AbortSignal
): Promise<Stream[]> {
  const { query, epNum } = parseSlugForQuery(slug);
  const searchTerm = query || slug.replace(/-/g, " ");
  const videos = await searchHentaiTv(
    providerContext.axios,
    searchTerm,
    signal,
    providerContext.commonHeaders
  );
  if (videos.length === 0) return [];

  const exact =
    videos.find((v) => v.slug === slug) ||
    videos.find((v) => v.ep === epNum) ||
    videos[0];
  if (!exact?.embedUrl) return [];

  return resolveNhplayerEmbed(exact.embedUrl, providerContext, signal);
}

export const getStream = async function ({
  link,
  type,
  signal,
  providerContext,
  isDownload,
}: {
  link: string;
  type?: string;
  signal?: AbortSignal;
  providerContext: ProviderContext;
  isDownload?: boolean;
}): Promise<Stream[]> {
  try {
    const baseUrl = await resolveBaseUrl(providerContext);
    let preferredQuality = "1080p";
    try {
      const pref = await providerContext.kvStore?.get<string>("preferredQuality");
      if (pref) preferredQuality = pref;
    } catch {}

    if (/\.(m3u8|mpd|mp4|mkv)(\?.*)?$/i.test(link)) {
      const streamType = link.includes(".m3u8")
        ? "m3u8"
        : link.includes(".mpd")
        ? "mpd"
        : "mp4";
      return [
        {
          server: "Direct Stream",
          link,
          type: streamType,
          headers: {
            Referer: `${baseUrl}/`,
            Origin: baseUrl,
          },
        },
      ];
    }

    // If link is a hentai.tv page or nhplayer.com embed, try direct HTTP hentaimama first (no WebView needed), then nhplayer WebView
    if (link.includes("hentai.tv/") || link.includes("nhplayer.com/")) {
      const hmSlug = extractSlug(link);
      if (hmSlug && link.includes("hentai.tv/")) {
        try {
          const hmStreams = await fetchFromHentaimama(hmSlug, providerContext, signal);
          if (hmStreams.length > 0) {
            return sortStreams(hmStreams, isDownload, preferredQuality);
          }
        } catch (e: any) {
          if (e.name === "CanceledError" || e.name === "AbortError") throw e;
        }
      }

      if (link.includes("nhplayer.com/")) {
        const nhStreams = await resolveNhplayerEmbed(link, providerContext, signal);
        if (nhStreams.length > 0) {
          return sortStreams(nhStreams, isDownload, preferredQuality);
        }
      } else {
        const htvStreams = await fetchFromHentaiTv(hmSlug, providerContext, signal);
        if (htvStreams.length > 0) {
          return sortStreams(htvStreams, isDownload, preferredQuality);
        }
      }
    }

    // If link is already an hstream.moe page, resolve it directly first
    if (link.includes("hstream.moe/hentai/")) {
      try {
        const directHstream = await resolveHstreamEpisodePage(link, providerContext, signal);
        if (directHstream.length > 0) {
          return sortStreams(directHstream, isDownload, preferredQuality);
        }
      } catch (e: any) {
        if (e.name === "CanceledError" || e.name === "AbortError") throw e;
      }
    }

    const slug = extractSlug(link);
    if (!slug) return [];

    // Attempt 1: Direct programmatic hanime.tv handshake (pure-JS crypto + cookie forwarding)
    try {
      const directStreams = await executeDirectHandshake(
        baseUrl,
        slug,
        providerContext,
        signal
      );
      if (directStreams && directStreams.length > 0) {
        return sortStreams(directStreams, isDownload, preferredQuality);
      }
    } catch (directErr: any) {
      if (directErr.name === "CanceledError" || directErr.name === "AbortError") throw directErr;
      console.warn(
        "[hanime] Direct handshake failed, trying fallbacks:",
        directErr.message || directErr
      );
    }

    // Attempt 2: Direct HStream resolution
    try {
      const hstreamStreams = await fetchFromHstream(slug, providerContext, signal);
      if (hstreamStreams && hstreamStreams.length > 0) {
        return sortStreams(hstreamStreams, isDownload, preferredQuality);
      }
    } catch (hsErr: any) {
      if (hsErr.name === "CanceledError" || hsErr.name === "AbortError") throw hsErr;
      console.warn("[hanime] HStream fallback failed:", hsErr.message || hsErr);
    }

    // Attempt 3: Direct HTTP Hentaimama resolution (no WebView needed, returns direct MP4)
    try {
      const hmStreams = await fetchFromHentaimama(slug, providerContext, signal);
      if (hmStreams && hmStreams.length > 0) {
        return sortStreams(hmStreams, isDownload, preferredQuality);
      }
    } catch (hmErr: any) {
      if (hmErr.name === "CanceledError" || hmErr.name === "AbortError") throw hmErr;
      console.warn("[hanime] Hentaimama fallback failed:", hmErr.message || hmErr);
    }

    // Attempt 4: Hentai.tv + nhplayer WebView fallback
    try {
      const htvStreams = await fetchFromHentaiTv(slug, providerContext, signal);
      if (htvStreams && htvStreams.length > 0) {
        return sortStreams(htvStreams, isDownload, preferredQuality);
      }
    } catch (htvErr: any) {
      if (htvErr.name === "CanceledError" || htvErr.name === "AbortError") throw htvErr;
      console.warn("[hanime] Hentai.tv fallback failed:", htvErr.message || htvErr);
    }

    // Attempt 5: WebView fallback (waits for Cloudflare clearance & hooks fetch/XHR/video)
    if (providerContext.openWebView) {
      const watchUrl = link.startsWith("http")
        ? link
        : `${baseUrl}/videos/hentai/${slug}`;

      const result = await providerContext.openWebView(watchUrl, {
        title: "Loading Hanime Stream...",
        timeoutMs: 45000,
        injectedJavaScript: buildWebViewCaptureScript(baseUrl, "Hanime WebView"),
      });

      let data = result?.data;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch {}
      }

      if (Array.isArray(data) && data.length > 0) {
        const valid = data.filter((s) => s && s.link);
        if (valid.length > 0) {
          return sortStreams(valid, isDownload, preferredQuality);
        }
      }
    }

    return [];
  } catch (err: any) {
    console.error("[hanime] getStream fatal error:", err.message || err);
    return [];
  }
};
