import { Board } from './board/Board'
import { useDefaultBoard } from './board/useBoard'

export default function App() {
  const state = useDefaultBoard()
  if (state.kind === 'ready') return <Board replicas={state.replicas} />
  return (
    <main className="shell" aria-live="polite">
      {state.kind === 'error' ? (
        <>
          <h1>Board could not open</h1>
          <p className="shell__error">{state.message}</p>
        </>
      ) : null}
    </main>
  )
}
