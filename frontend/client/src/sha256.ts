/** SHA-256 of a text's UTF-8 bytes, as hex: the in-memory Morgan hashes a request's payload as the Rust core does. */

const K = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const rotate = (x: number, n: number) => (x >>> n) | (x << (32 - n))

/** A word of an array the code fills itself, so it is always there. */
const at = (words: Uint32Array, i: number) => words[i] ?? 0

/** The message padded to whole 64-byte blocks, with its bit length at the end. */
function padded(text: string): Uint8Array {
  const bytes = new TextEncoder().encode(text)
  const length = Math.ceil((bytes.length + 9) / 64) * 64
  const out = new Uint8Array(length)
  out.set(bytes)
  out[bytes.length] = 0x80
  new DataView(out.buffer).setUint32(length - 4, bytes.length * 8)
  return out
}

function schedule(block: DataView): Uint32Array {
  const w = new Uint32Array(64)
  for (let i = 0; i < 16; i += 1) w[i] = block.getUint32(i * 4)
  for (let i = 16; i < 64; i += 1) {
    const a = at(w, i - 15)
    const b = at(w, i - 2)
    w[i] = (at(w, i - 16) + (rotate(a, 7) ^ rotate(a, 18) ^ (a >>> 3)) + at(w, i - 7) + (rotate(b, 17) ^ rotate(b, 19) ^ (b >>> 10))) >>> 0
  }
  return w
}

function step(v: Uint32Array, k: number, word: number) {
  const [a, b, c, d, e, f, g, h] = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => at(v, i)) as [number, number, number, number, number, number, number, number]
  const t1 = (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + k + word) >>> 0
  const t2 = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0
  v.set([(t1 + t2) >>> 0, a, b, c, (d + t1) >>> 0, e, f, g])
}

function round(hash: Uint32Array, block: DataView) {
  const w = schedule(block)
  const v = Uint32Array.from(hash)
  for (let i = 0; i < 64; i += 1) step(v, at(K, i), at(w, i))
  for (let i = 0; i < 8; i += 1) hash[i] = (at(hash, i) + at(v, i)) >>> 0
}

export function sha256(text: string): string {
  const hash = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  const bytes = padded(text)
  for (let at = 0; at < bytes.length; at += 64) round(hash, new DataView(bytes.buffer, at, 64))
  return [...hash].map((word) => word.toString(16).padStart(8, '0')).join('')
}

function byKey(a: string, b: string): number {
  if (a === b) return 0
  return a < b ? -1 : 1
}

/** JSON with every object's keys sorted, as `canonical` in the Rust protocol. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value != null && typeof value === 'object') {
    const fields = Object.entries(value as Record<string, unknown>).toSorted(([a], [b]) => byKey(a, b))
    return `{${fields.map(([key, field]) => `${JSON.stringify(key)}:${canonical(field)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export const payloadHash = (payload: unknown) => `sha256:${sha256(canonical(payload))}`
