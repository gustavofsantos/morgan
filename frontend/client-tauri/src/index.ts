import type { MorganClient, Signal } from '@morgan/client'
import { MorganError } from '@morgan/client'
import type { Command, Event, Work } from '@morgan/protocol'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link'

/** Tauri events the shell emits. Keep in sync with shells/tauri/src/main.rs. */
const EVENT = 'morgan://event'
const RECONNECTED = 'morgan://reconnected'
const WORK = 'morgan://work'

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
      const works = listen<Work>(WORK, ({ payload }) => listener({ kind: 'work', work: payload }))
      const reconnected = listen(RECONNECTED, () => listener({ kind: 'reconnected' }))
      const stops = [later(events), later(works), later(reconnected)]
      return () => {
        for (const stop of stops) stop()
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
    saveFile: (name: string, text: string) => invoke<string>('save_file', { name, text }),
    openUrl: (url: string) => invoke<undefined>('open_url', { url }),
  }
}
