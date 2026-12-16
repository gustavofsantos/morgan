import { App } from '@morgan/app'
import type { MorganClient } from '@morgan/client'
import { createSample } from '@morgan/client'
import { createTauriClient, insideTauri } from '@morgan/client-tauri'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// In the app window, the daemon; in a plain browser (`pnpm web`), an in-memory Morgan with the sample shop
// that Storybook also uses, to try the interface.
// There the links of addenda open in a new tab.
async function inBrowser(): Promise<MorganClient> {
  const sample = (await createSample()).client
  // In development, the sample's client is on the page, so the end-to-end tests can play an agent (startWork, asAgent).
  if (import.meta.env.DEV) Object.assign(globalThis, { __morgan: sample })
  return {
    request: (command) => sample.request(command),
    subscribe: (listener) => sample.subscribe(listener),
    onOpen: (listener) => sample.onOpen(listener),
    copyText: (text) => sample.copyText(text),
    saveFile: (name, text) => sample.saveFile(name, text),
    openUrl: async (url) => {
      await sample.openUrl(url)
      window.open(url, '_blank', 'noopener')
    },
  }
}

const client: MorganClient = insideTauri() ? createTauriClient() : await inBrowser()

const root = document.getElementById('root')
if (root != null) createRoot(root).render(<StrictMode><App client={client} /></StrictMode>)
