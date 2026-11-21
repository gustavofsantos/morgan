import { Board } from './board/Board'
import { useBoardLoader, type BoardState } from './board/useBoard'
import { Home } from './home/Home'
import { SettingsDialog } from './settings/SettingsDialog'
import { useSettings } from './settings/useSettings'

export default function App() {
  const { state, switchTo, goHome, notice } = useBoardLoader()
  const settings = useSettings()
  // Until the file is read, or outside the app, the defaults apply.
  const grid = settings.context.view?.settings.canvas.grid ?? true
  return (
    <>
      <Screen state={state} grid={grid} switchTo={switchTo} goHome={goHome} notice={notice} />
      <SettingsDialog settings={settings} />
    </>
  )
}

function Screen({
  state,
  grid,
  switchTo,
  goHome,
  notice,
}: {
  state: BoardState
  grid: boolean
  switchTo: (boardId: string) => void
  goHome: () => void
  notice: string
}) {
  if (state.kind === 'ready') return <Board replicas={state.replicas} grid={grid} onSwitchBoard={switchTo} onGoHome={goHome} notice={notice} />
  if (state.kind === 'home') return <Home openBoard={switchTo} notice={notice} />
  if (state.kind === 'loading') return <main className="shell shell--loading" aria-busy="true" aria-label="Opening board" />
  return (
    <main className="shell shell--error" role="alert">
      <h1>Board could not open</h1>
      <p className="shell__error">{state.message}</p>
      <p className="shell__hint">Your data is untouched. Quit and reopen Morgan to try again.</p>
    </main>
  )
}
