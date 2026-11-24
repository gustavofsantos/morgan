// A terminal's keystrokes and resizes reach the core in order (#183). Each call is its own request,
// and requests can overtake each other (the dev bridge's fetches, Tauri's async commands), which
// would type "the-view" as "thev-iew". So at most one call is in flight; what is typed meanwhile is
// joined into the next one, and a resize replaces a resize still waiting.

export type Command =
  | { kind: 'input'; data: string; binary: boolean }
  | { kind: 'resize'; cols: number; rows: number }

export type CommandQueue = { push: (command: Command) => void }

/** Sends one command at a time, in order, merging what waits. `send` failures are dropped: the next command still goes. */
export function createCommandQueue(send: (command: Command) => Promise<unknown>): CommandQueue {
  const waiting: Command[] = []
  let sending = false
  const drain = () => {
    const next = waiting.shift()
    if (!next) {
      sending = false
      return
    }
    send(next).catch(() => undefined).finally(drain)
  }
  return {
    push(command) {
      const last = waiting.at(-1)
      if (last?.kind === 'input' && command.kind === 'input' && last.binary === command.binary) last.data += command.data
      else if (last?.kind === 'resize' && command.kind === 'resize') waiting[waiting.length - 1] = command
      else waiting.push({ ...command })
      if (!sending) {
        sending = true
        drain()
      }
    },
  }
}
