import { App } from '@morgan/app'
import type { MorganClient } from '@morgan/client'
import { createMemoryClient } from '@morgan/client'
import { createTauriClient, insideTauri } from '@morgan/client-tauri'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// In the app window, the daemon; in a plain browser (`pnpm web`), an in-memory Morgan to try the interface.
const client: MorganClient = insideTauri()
  ? createTauriClient()
  : createMemoryClient([{ title: 'Exemplo no navegador' }])

const root = document.getElementById('root')
if (root != null) createRoot(root).render(<StrictMode><App client={client} /></StrictMode>)
