import { useActorRef, useSelector } from '@xstate/react'
import { LinkIcon } from '../icons'
import { copyLinkMachine } from './copyLinkMachine'
import { docLink } from './docLink'

type Props = { docId: string; machine?: typeof copyLinkMachine }

const LABELS = { idle: 'Copy link', copying: 'Copy link', copied: 'Copied', failed: "Couldn't copy" } as const

/** Copies the document's link (`morgan://doc/<id>`) so a person can hand it to an agent (#191). Key it by `docId`. */
export function CopyLinkButton({ docId, machine = copyLinkMachine }: Props) {
  const actor = useActorRef(machine, { input: { docId } })
  const state = useSelector(actor, (snapshot) => snapshot.value)
  const label = LABELS[state]
  return (
    <button type="button" className="copy-link" data-state={state} aria-label={label} title={`${label}: ${docLink(docId)}`} onClick={() => actor.send({ type: 'COPY' })}>
      {state === 'idle' || state === 'copying' ? <LinkIcon size={18} /> : <output>{label}</output>}
    </button>
  )
}
