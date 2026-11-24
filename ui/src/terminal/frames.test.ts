import { describe, expect, it } from 'vitest'
import { decodeFrame, encodeFrame, frameBytes, type TerminalFrame } from './frames'

const bytes = (...values: number[]) => Uint8Array.from(values)

describe('terminal frames', () => {
  it('round-trips every kind', () => {
    const frames: TerminalFrame[] = [
      { kind: 'snapshot', bytes: bytes(27, 91, 72) },
      { kind: 'output', bytes: bytes(104, 105) },
      { kind: 'resized', cols: 300, rows: 40 },
      { kind: 'exited', code: 258, signal: 'Hangup' },
      { kind: 'exited', code: 0, signal: null },
    ]
    for (const frame of frames) expect(decodeFrame(encodeFrame(frame))).toEqual(frame)
  })

  it('reads the bytes the core writes (tag, then payload)', () => {
    expect(decodeFrame(bytes(1, 0x6c, 0x73))).toEqual({ kind: 'output', bytes: bytes(0x6c, 0x73) })
    expect(decodeFrame(bytes(2, 1, 44, 0, 40))).toEqual({ kind: 'resized', cols: 300, rows: 40 })
    expect(decodeFrame(bytes(3, 0, 0, 1, 2, 72))).toEqual({ kind: 'exited', code: 258, signal: 'H' })
  })

  it('refuses an unknown tag and a short payload', () => {
    expect(decodeFrame(bytes(9, 1))).toBeNull()
    expect(decodeFrame(bytes(2, 1, 2))).toBeNull()
    expect(decodeFrame(bytes(3, 0))).toBeNull()
  })

  it('takes the bytes of an ArrayBuffer, a view or base64, and nothing else', () => {
    expect(frameBytes(bytes(1, 2).buffer)).toEqual(bytes(1, 2))
    expect(frameBytes(bytes(0, 1, 2).subarray(1))).toEqual(bytes(1, 2))
    expect(frameBytes(btoa('\x01hi'))).toEqual(bytes(1, 104, 105))
    expect(frameBytes({ not: 'bytes' })).toBeNull()
  })
})
