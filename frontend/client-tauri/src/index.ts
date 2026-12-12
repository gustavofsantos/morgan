import type { MorganClient, Signal } from '@morgan/client'
import { MorganError } from '@morgan/client'
import type { Command, Event } from '@morgan/protocol'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link'

/** Tauri events the shell emits. Keep in sync with shells/tauri/src/main.rs. */
const EVENT = 'morgan://event'
const RECONNECTED = 'morgan://reconnected'

function later(stop: Promise<() => void>): () => void {
  return () => {
    void stop.then((unlisten) => unlisten())
  }
}

/** True inside the Morgan.app window. */
export function insideTauri(): boolean {
  return isTauri()
}

/** The client of Morgan.app: each request goes through the shell to the daemon. */
export function createTauriClient(): MorganClient {
  return {
    async request(command: Command) {
      try {
        return await invoke('request', { command })
      } catch (error) {
        throw MorganError.from(error)
      }
    },
    subscribe(listener: (signal: Signal) => void) {
      const events = listen<Event>(EVENT, ({ payload }) => listener({ kind: 'event', event: payload }))
      const reconnected = listen(RECONNECTED, () => listener({ kind: 'reconnected' }))
      const stopEvents = later(events)
      const stopReconnected = later(reconnected)
      return () => {
        stopEvents()
        stopReconnected()
      }
    },
    onOpen(listener: (uri: string) => void) {
      const deliver = (urls: string[] | null) => {
        for (const url of urls ?? []) listener(url)
      }
      void getCurrent().then(deliver)
      return later(onOpenUrl(deliver))
    },
    copyText: (text: string) => writeText(text),
  }
}
