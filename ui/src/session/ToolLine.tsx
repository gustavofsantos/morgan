import { memo, useId } from 'react'
import type { ActorRefFrom } from 'xstate'
import { CaretDownIcon, CaretRightIcon } from '../icons'
import type { ToolOutcome } from './sessionCore'
import type { toolDisclosureMachine } from './toolDisclosure'
import { clip, describeTool, formatPayload, partKey, type ToolPart } from './toolLines'
import type { ToolStatus } from './transcriptView'

const STATUS_LABEL: Record<ToolStatus, string> = { running: 'Running', error: 'Failed', done: 'Done', interrupted: 'Interrupted' }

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
 * and result and the Activity view it belongs to. A failed call always shows its error. The line
 * keeps one height and a fixed status slot whatever the status is, so a call that starts, finishes
 * or fails moves nothing around it. Memoized: a streamed frame re-renders none of the lines.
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
        <span className="agent-tool-status" data-outcome={status}>{STATUS_LABEL[status]}</span>
        {status === 'running' && <i className="agent-tool-progress" aria-hidden="true" />}
      </button>
      {error !== null && (
        <div className="agent-tool-error">
          <strong>Error</strong>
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
