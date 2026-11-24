// What a terminal says about itself when its screen is not the whole story (#184): the shell is
// starting, it could not start, or it ended. The screen stays underneath; this is a strip over it.
import type { ActorRefFrom } from 'xstate'
import { useSelector } from '@xstate/react'
import { endedText } from './exitText'
import type { terminalViewMachine } from './viewMachine'

type View = ActorRefFrom<typeof terminalViewMachine>
type Mode = 'running' | 'starting' | 'failed' | 'ended'

function modeOf(state: ReturnType<View['getSnapshot']>): Mode {
  if (state.matches('attached')) return 'running'
  if (state.matches('failed')) return 'failed'
  if (state.matches('ended')) return 'ended'
  return 'starting'
}

export function TerminalStatus({ actor }: { actor: View }) {
  const mode = useSelector(actor, modeOf)
  const error = useSelector(actor, (state) => state.context.error)
  const exit = useSelector(actor, (state) => state.context.exit)
  const stopped = useSelector(actor, (state) => state.context.info?.state === 'stopped_by_quit')
  if (mode === 'running') return null
  if (mode === 'starting') return <output className="node__terminal-status">Starting…</output>
  if (mode === 'failed') {
    return (
      <p className="node__terminal-status" data-tone="danger" role="alert">
        <span>{error || 'The terminal could not start.'}</span>
        <button type="button" onClick={() => actor.send({ type: 'RETRY' })}>Try again</button>
      </p>
    )
  }
  return <output className="node__terminal-status">{endedText(exit, stopped)}</output>
}
