import { BoardScreen } from './board/BoardScreen'
import { useBoardLoader, type BoardState } from './board/useBoard'
import { Home } from './home/Home'
import { Knowledge } from './knowledge/Knowledge'
import { QuitDialog } from './session/QuitDialog'
import { SettingsDialog } from './settings/SettingsDialog'
import { useSettings } from './settings/useSettings'

export default function App() {
  const { state, switchTo, goHome, goKnowledge, notice } = useBoardLoader()
  const settings = useSettings()
  // Until the file is read, or outside the app, the defaults apply.
  const grid = settings.context.view?.settings.canvas.grid ?? true
  return (
    <>
      <Screen state={state} grid={grid} switchTo={switchTo} goHome={goHome} goKnowledge={goKnowledge} notice={notice} />
      <SettingsDialog settings={settings} />
      <QuitDialog />
    </>
  )
}

function Screen({
  state,
  grid,
  switchTo,
  goHome,
  goKnowledge,
  notice,
}: {
  state: BoardState
  grid: boolean
  switchTo: (boardId: string) => void
  goHome: () => void
  goKnowledge: () => void
  notice: string
}) {
  if (state.kind === 'ready') return <BoardScreen key={state.board.id} board={state.board} grid={grid} onSwitchBoard={switchTo} onGoHome={goHome} notice={notice} />
  if (state.kind === 'home') return <Home openBoard={switchTo} openKnowledge={goKnowledge} notice={notice} />
  if (state.kind === 'knowledge') return <Knowledge openBoard={switchTo} goHome={goHome} />
  if (state.kind === 'loading') return <main className="shell shell--loading" aria-busy="true" aria-label="Opening board" />
  return (
    <main className="shell shell--error" role="alert">
      <h1>Board could not open</h1>
      <p className="shell__error">{state.message}</p>
      <p className="shell__hint">Your data is untouched. Quit and reopen Morgan to try again.</p>
    </main>
  )
}
