import { memo, useId } from 'react'
import type { ActorRefFrom } from 'xstate'
import { CaretDownIcon, CaretRightIcon } from '../icons'
import type { ToolOutcome } from './sessionCore'
import type { toolDisclosureMachine } from './toolDisclosure'
import { clip, describeTool, formatPayload, partKey, type ToolPart } from './toolLines'
import type { ToolStatus } from './transcriptView'

const STATUS_LABEL: Record<Exclude<ToolStatus, 'done'>, string> = { running: 'Running', error: 'Failed', interrupted: 'Interrupted' }

type Tools = ActorRefFrom<typeof toolDisclosureMachine>

type Props = {
  id: string
  name: string
  args: unknown
  /** Null until the call has a result. */
  outcome: ToolOutcome | null
  status: ToolStatus
  open: boolean
  current: boolean
  /** Which of its texts the reader has unclipped. */
  full: Readonly<Record<ToolPart, boolean>>
  tools: Tools
}

/** Text cut to its head, with a control for the rest. `part` names it for the disclosure machine. */
function Clipped({ id, part, text, full, tools }: { id: string; part: ToolPart; text: string; full: boolean; tools: Tools }) {
  const { shown, hidden } = clip(text)
  return (
    <>
      <pre className="agent-tool-text">{full ? text : shown}</pre>
      {hidden > 0 && (
        <button type="button" className="agent-tool-more" aria-expanded={full} onClick={() => tools.send({ type: 'REVEAL', key: partKey(id, part) })}>
          {full ? 'Show less' : `Show all (${hidden.toLocaleString('en-US')} more characters)`}
        </button>
      )}
    </>
  )
}

const isEmpty = (value: unknown) => value === undefined || value === null || (typeof value === 'object' && Object.keys(value).length === 0)

/**
 * One tool call as one line: what it did, and how it went. Activating the line opens its arguments
 * and result and selects the matching Activity tab without revealing the sidebar. A failed call always shows its error. The line
 * shows a status for running, failed and interrupted calls. Memoized to keep streamed text
 * updates separate from the tool rows.
 */
export const ToolLine = memo(function ToolLine({ id, name, args, outcome, status, open, current, full, tools }: Props) {
  const panel = useId()
  const summary = describeTool(name, args, outcome, status)
  const error = outcome !== null && 'Error' in outcome ? outcome.Error : null
  const success = outcome !== null && 'Success' in outcome ? outcome.Success : undefined
  return (
    <div className="agent-tool" data-status={status} data-current={current || undefined}>
      <button
        type="button"
        className="agent-tool-line"
        aria-expanded={open}
        aria-controls={panel}
        aria-current={current ? 'true' : undefined}
        onClick={() => tools.send({ type: 'ACTIVATE', call: id, view: summary.view })}
      >
        {open ? <CaretDownIcon size={12} /> : <CaretRightIcon size={12} />}
        <span className="agent-tool-summary">{summary.text}</span>
        {status !== 'done' && <span className="agent-tool-status" data-outcome={status}>{STATUS_LABEL[status]}</span>}
      </button>
      {error !== null && (
        <div className="agent-tool-error">
          <Clipped id={id} part="error" text={error} full={full.error} tools={tools} />
        </div>
      )}
      <div id={panel} className="agent-tool-detail" hidden={!open}>
        {open && (
          <dl>
            <dt>Arguments</dt>
            <dd>{isEmpty(args) ? <p className="agent-tool-note">No arguments.</p> : <Clipped id={id} part="arguments" text={formatPayload(args)} full={full.arguments} tools={tools} />}</dd>
            {error === null && (
              <>
                <dt>Result</dt>
                <dd>
                  {status === 'running' && <p className="agent-tool-note">Waiting for the result…</p>}
                  {status === 'interrupted' && <p className="agent-tool-note">No result: the run ended first.</p>}
                  {status === 'done' && (isEmpty(success) ? <p className="agent-tool-note">Done, with no result to show.</p> : <Clipped id={id} part="result" text={formatPayload(success)} full={full.result} tools={tools} />)}
                </dd>
              </>
            )}
          </dl>
        )}
      </div>
    </div>
  )
})
