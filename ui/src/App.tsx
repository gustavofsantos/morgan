import { invoke, isTauri } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'

type Health = {
  version: string
  store_path: string
  journal_mode: string
  schema_version: number
}

type HealthState =
  | { kind: 'loading' }
  | { kind: 'ready'; health: Health }
  | { kind: 'error'; message: string }

function useHealth(): HealthState {
  const [state, setState] = useState<HealthState>({ kind: 'loading' })
  useEffect(() => {
    if (!isTauri()) {
      setState({ kind: 'error', message: 'Running in a plain browser: start the app with `pnpm tauri dev`.' })
      return
    }
    invoke<Health>('health')
      .then((health) => setState({ kind: 'ready', health }))
      .catch((error: unknown) => setState({ kind: 'error', message: String(error) }))
  }, [])
  return state
}

export default function App() {
  const health = useHealth()
  return (
    <main className="shell">
      <header className="shell__header">
        <h1>Morgan</h1>
        <p className="shell__tagline">Boards, documents and tags. Canvas lands in M1.1.</p>
      </header>
      <section className="status" aria-live="polite">
        <h2>Local store</h2>
        {health.kind === 'loading' && <p className="status__muted">Opening store…</p>}
        {health.kind === 'error' && <p className="status__error">{health.message}</p>}
        {health.kind === 'ready' && (
          <dl className="status__grid">
            <dt>Version</dt>
            <dd>{health.health.version}</dd>
            <dt>Store</dt>
            <dd><code>{health.health.store_path}</code></dd>
            <dt>Journal</dt>
            <dd>{health.health.journal_mode}</dd>
            <dt>Schema</dt>
            <dd>v{health.health.schema_version}</dd>
          </dl>
        )}
      </section>
    </main>
  )
}
