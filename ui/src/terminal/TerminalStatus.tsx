// What a terminal says about itself when its screen is not the whole story (#184, #186): the shell
// is starting, it could not start, or it ended. The screen stays underneath, dimmed once it ended;
// this is a strip over it. An ended terminal offers Restart: a new shell in the same folder.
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
  const noScreen = useSelector(actor, (state) => state.context.noScreen)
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
  return (
    <p className="node__terminal-status" data-tone="ended">
      <output>{endedText(exit, stopped)}</output>
      {noScreen && <span className="node__terminal-status-note">No screen saved</span>}
      <button type="button" onPointerDown={(event) => event.stopPropagation()} onClick={() => actor.send({ type: 'RESTART' })}>Restart</button>
    </p>
  )
}
