import { App } from '@morgan/app'
import type { MorganClient } from '@morgan/client'
import { createSample } from '@morgan/client'
import { createTauriClient, insideTauri } from '@morgan/client-tauri'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// In the app window, the daemon; in a plain browser (`pnpm web`), an in-memory Morgan with the sample shop
// that Storybook also uses, to try the interface.
const sample = insideTauri() ? null : await createSample()
const client: MorganClient = sample == null ? createTauriClient() : sample.client
// In development, the sample's client is on the page, so the end-to-end tests can play an agent (startWork, asAgent).
if (import.meta.env.DEV && sample != null) Object.assign(globalThis, { __morgan: sample.client })

const root = document.getElementById('root')
if (root != null) createRoot(root).render(<StrictMode><App client={client} /></StrictMode>)
