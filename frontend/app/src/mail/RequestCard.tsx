import type { ApprovalRequest } from '@morgan/protocol'
import { useState } from 'react'

import { Markdown } from '../markdown/Markdown'
import type { Job } from './jobs'
import { shortHash, stateOf, textOf } from './request-view'

interface Props {
  request: ApprovalRequest
  onAct: (job: Job) => void
}

/** The payload: its plain words when it has them, and the exact JSON behind a fold. */
function Payload({ payload }: { payload: unknown }) {
  const text = textOf(payload)
  return (
    <>
      {text == null ? null : <div className="request-text"><Markdown text={text} color="white" heading="" /></div>}
      <details className="request-json" open={text == null}>
        <summary>Payload (JSON)</summary>
        <pre>{JSON.stringify(payload, null, 2)}</pre>
      </details>
    </>
  )
}

/** Reject with an optional note, which goes to the thread. */
function Reject({ onReject, onCancel }: { onReject: (note: string) => void; onCancel: () => void }) {
  const [note, setNote] = useState('')
  return (
    <div className="request-reject">
      <textarea aria-label="Why not" rows={2} value={note} placeholder="Why not? The agent reads this." onChange={(event) => setNote(event.target.value)} />
      <div className="request-actions">
        <button type="button" className="btn small" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn small danger" onClick={() => onReject(note)}>Reject</button>
      </div>
    </div>
  )
}

/** An approval request in its thread (design 9.4): what the agent wants to write outside, for the person to decide. */
export function RequestCard({ request, onAct }: Props) {
  const [rejecting, setRejecting] = useState(false)
  const parked = request.state === 'parked'
  const decide = (approve: boolean, note: string | null = null) =>
    onAct({ do: 'decide', request: request.address, approve, hash: request.hash, note })
  return (
    <section className={`request-card ${request.state}`} aria-label={`Request · ${request.kind} on ${request.target}`}>
      <header>
        <b className="grow">Request · {request.kind} on {request.target}</b>
        <span className="request-state">{stateOf(request)}</span>
      </header>
      <p className="request-summary">{request.summary}</p>
      <Payload payload={request.payload} />
      <div className="request-foot">
        <span className="grow mono">{shortHash(request.hash)} · {request.address}</span>
        {parked && !rejecting ? (
          <>
            <button type="button" className="btn small" onClick={() => setRejecting(true)}>Reject…</button>
            <button type="button" className="btn small dark" onClick={() => decide(true)}>Approve</button>
          </>
        ) : null}
      </div>
      {parked && rejecting ? <Reject onCancel={() => setRejecting(false)} onReject={(note) => decide(false, note)} /> : null}
      {parked ? (
        <p className="mail-cap">
          The runner executes it on its next tick. Approve is for this exact payload: if it changes, the hash changes and
          the request has to be decided again.
        </p>
      ) : null}
    </section>
  )
}
