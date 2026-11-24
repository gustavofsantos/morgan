// OSC 52 (#185): a program (tmux, vim, a remote session) asks the terminal to write the clipboard.
// Writes are allowed; reads (`?`) are refused, so a program cannot read what the person copied.

export type Osc52 = { kind: 'write'; text: string } | { kind: 'refused' } | { kind: 'ignored' }

/** Reads the payload of `OSC 52 ; <selection> ; <base64>`. */
export function parseOsc52(data: string): Osc52 {
  const split = data.indexOf(';')
  if (split === -1) return { kind: 'ignored' }
  const payload = data.slice(split + 1)
  if (payload === '?') return { kind: 'refused' }
  try {
    const bytes = Uint8Array.from(atob(payload), (char) => char.charCodeAt(0))
    return { kind: 'write', text: new TextDecoder().decode(bytes) }
  } catch {
    return { kind: 'ignored' }
  }
}
