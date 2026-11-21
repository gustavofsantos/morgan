import { Board } from './board/Board'
import { useDefaultBoard } from './board/useBoard'
import { SettingsDialog } from './settings/SettingsDialog'
import { useSettings } from './settings/useSettings'

export default function App() {
  const state = useDefaultBoard()
  const settings = useSettings()
  // Until the file is read, or outside the app, the defaults apply.
  const grid = settings.context.view?.settings.canvas.grid ?? true
  return (
    <>
      <Screen state={state} grid={grid} />
      <SettingsDialog settings={settings} />
    </>
  )
}

function Screen({ state, grid }: { state: ReturnType<typeof useDefaultBoard>; grid: boolean }) {
  if (state.kind === 'ready') return <Board replicas={state.replicas} grid={grid} />
  if (state.kind === 'loading') return <main className="shell shell--loading" aria-busy="true" aria-label="Opening board" />
  return (
    <main className="shell shell--error" role="alert">
      <h1>Board could not open</h1>
      <p className="shell__error">{state.message}</p>
      <p className="shell__hint">Your data is untouched. Quit and reopen Morgan to try again.</p>
    </main>
  )
}
