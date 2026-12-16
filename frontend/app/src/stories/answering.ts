import type { MorganClient } from '@morgan/client'
import type { Command } from '@morgan/protocol'

/** The client with one command answered differently, for states the sample shop never reaches. */
export const answering = (inner: MorganClient, cmd: Command['cmd'], answer: () => Promise<unknown>): MorganClient => ({
  request: (command) => (command.cmd === cmd ? answer() : inner.request(command)),
  subscribe: (listener) => inner.subscribe(listener),
  onOpen: (listener) => inner.onOpen(listener),
  copyText: (text) => inner.copyText(text),
  saveFile: (name, text) => inner.saveFile(name, text),
  openUrl: (url) => inner.openUrl(url),
})
