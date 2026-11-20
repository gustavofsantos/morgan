import { Board } from './board/Board'
import { useDefaultBoard } from './board/useBoard'

export default function App() {
  const state = useDefaultBoard()
  if (state.kind === 'ready') return <Board replicas={state.replicas} />
  if (state.kind === 'loading') return <main className="shell shell--loading" aria-busy="true" aria-label="Opening board" />
  return (
    <main className="shell shell--error" role="alert">
      <h1>Board could not open</h1>
      <p className="shell__error">{state.message}</p>
      <p className="shell__hint">Your data is untouched. Quit and reopen Morgan to try again.</p>
    </main>
  )
}
