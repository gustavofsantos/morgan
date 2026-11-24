import { Channel, invoke, isTauri } from '@tauri-apps/api/core'

export const coreAvailable = () => isTauri() || (import.meta.env.DEV && import.meta.env.VITE_MORGAN_BROWSER === '1')

export async function invokeCore<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  if (import.meta.env.DEV && !isTauri() && import.meta.env.VITE_MORGAN_BROWSER === '1') {
    const response = await fetch(`/__morgan_dev/commands/${command}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args),
    })
    const result: unknown = await response.json()
    if (!response.ok) throw new Error(JSON.stringify(result))
    return result as T
  }
  return invoke<T>(command, args)
}

export type Unsubscribe = () => void

/**
 * Splits a server-sent event stream into the JSON payloads of its `data:` lines. Feed it chunks as
 * they arrive; it keeps a partial event until the blank line that ends it.
 */
export function createEventParser(onMessage: (message: unknown) => void): (chunk: string) => void {
  let buffer = ''
  return (chunk) => {
    buffer += chunk.replaceAll('\r\n', '\n')
    let end = buffer.indexOf('\n\n')
    while (end !== -1) {
      const event = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      const data = event.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')
      if (data) onMessage(JSON.parse(data))
      end = buffer.indexOf('\n\n')
    }
  }
}

async function readStream(command: string, args: Record<string, unknown>, signal: AbortSignal, onMessage: (message: unknown) => void): Promise<void> {
  const response = await fetch(`/__morgan_dev/streams/${command}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal,
  })
  if (!response.ok || !response.body) throw new Error(`stream ${command} failed (${response.status})`)
  const parse = createEventParser(onMessage)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    parse(value)
  }
}

/**
 * Listens to a core stream command, in order. In the app it is a Tauri channel; in the dev browser
 * the bridge serves the same events as server-sent events. `onClose` runs when the stream ends or
 * fails (not when the caller unsubscribes). Returns the unsubscribe.
 */
export function subscribeCore(command: string, args: Record<string, unknown>, onMessage: (message: unknown) => void, onClose: (error?: unknown) => void): Unsubscribe {
  if (import.meta.env.DEV && !isTauri() && import.meta.env.VITE_MORGAN_BROWSER === '1') {
    const controller = new AbortController()
    readStream(command, args, controller.signal, onMessage).then(
      () => onClose(),
      (error: unknown) => { if (!controller.signal.aborted) onClose(error) },
    )
    return () => controller.abort()
  }
  let open = true
  const channel = new Channel<unknown>((message) => { if (open) onMessage(message) })
  // A caller that acknowledges (a terminal's flow control) chooses the id, so it can name the stream.
  const subscriptionId = typeof args.subscriptionId === 'string' ? args.subscriptionId : crypto.randomUUID()
  invoke(command, { ...args, subscriptionId, onEvent: channel }).then(() => onClose(), (error: unknown) => onClose(error))
  return () => {
    open = false
    void invoke(command === 'terminal_attach' ? 'terminal_detach' : command.replace('subscribe', 'unsubscribe'), { subscriptionId })
  }
}
