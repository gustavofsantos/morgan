// The frames the core streams to a terminal view (#183): one tag byte, then the payload. The same
// bytes arrive as an `ArrayBuffer` over a Tauri channel and as base64 over the dev bridge. The tags
// match `frame` in `crates/morgan/src/app_terminal_host.rs`.

export type TerminalFrame =
  /** The screen as escape sequences, to redraw a fresh terminal. */
  | { kind: 'snapshot'; bytes: Uint8Array }
  /** Raw output, exactly as the program wrote it. */
  | { kind: 'output'; bytes: Uint8Array }
  | { kind: 'resized'; cols: number; rows: number }
  | { kind: 'exited'; code: number; signal: string | null }

const SNAPSHOT = 0
const OUTPUT = 1
const RESIZED = 2
const EXITED = 3

const u16 = (bytes: Uint8Array, at: number) => ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0)
const u32 = (bytes: Uint8Array, at: number) => u16(bytes, at) * 65536 + u16(bytes, at + 2)

/** Reads one frame; `null` for a tag this build does not know or a payload that is too short. */
export function decodeFrame(frame: Uint8Array): TerminalFrame | null {
  const payload = frame.subarray(1)
  switch (frame[0]) {
    case SNAPSHOT:
      return { kind: 'snapshot', bytes: payload }
    case OUTPUT:
      return { kind: 'output', bytes: payload }
    case RESIZED:
      return payload.length === 4 ? { kind: 'resized', cols: u16(payload, 0), rows: u16(payload, 2) } : null
    case EXITED: {
      if (payload.length < 4) return null
      const signal = new TextDecoder().decode(payload.subarray(4))
      return { kind: 'exited', code: u32(payload, 0), signal: signal || null }
    }
    default:
      return null
  }
}

/** The bytes of a frame as the transport delivers it: an `ArrayBuffer` (app) or base64 text (browser bridge). */
export function frameBytes(message: unknown): Uint8Array | null {
  if (message instanceof ArrayBuffer) return new Uint8Array(message)
  if (ArrayBuffer.isView(message)) return new Uint8Array(message.buffer, message.byteOffset, message.byteLength)
  if (typeof message !== 'string') return null
  try {
    return Uint8Array.from(atob(message), (char) => char.charCodeAt(0))
  } catch {
    return null
  }
}

/** Encodes a frame, for fakes and tests. */
export function encodeFrame(frame: TerminalFrame): Uint8Array {
  const tagged = (tag: number, payload: Uint8Array) => Uint8Array.from([tag, ...payload])
  switch (frame.kind) {
    case 'snapshot':
      return tagged(SNAPSHOT, frame.bytes)
    case 'output':
      return tagged(OUTPUT, frame.bytes)
    case 'resized':
      return Uint8Array.from([RESIZED, frame.cols >> 8, frame.cols & 255, frame.rows >> 8, frame.rows & 255])
    case 'exited': {
      const code = [frame.code >>> 24, (frame.code >>> 16) & 255, (frame.code >>> 8) & 255, frame.code & 255]
      return tagged(EXITED, Uint8Array.from([...code, ...new TextEncoder().encode(frame.signal ?? '')]))
    }
  }
}
