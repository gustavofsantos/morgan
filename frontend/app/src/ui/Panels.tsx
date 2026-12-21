import type { AppEvent } from '../appTypes'
import { SettingsPanel } from '../settings/Settings'
import type { SettingsActor } from '../settings/machine'
import { Chooser } from './Chooser'
import { Connect } from './Connect'
import { LAYER } from './layer'

interface Props {
  picking: boolean
  connecting: boolean
  /** Configurações, while open. */
  settings: SettingsActor | null
  send: (event: AppEvent) => void
}

/** The panels that open over the wall: the new board chooser, Configurações and Conectar um agente. */
export function Panels({ picking, connecting, settings, send }: Props) {
  return (
    <>
      {picking ? <Chooser onPick={(layout) => send({ type: 'create', layout })} onCancel={() => send({ type: 'cancelNew' })} /> : null}
      {settings == null ? null : (
        <SettingsPanel actor={settings}
          onConnect={() => { send({ type: 'closeSettings' }); send({ type: 'connectAgent' }) }} />
      )}
      {connecting ? (
        <Connect onClose={() => send({ type: 'closeConnect' })}
          onCopy={(text) => send({ type: 'copyText', text, done: 'Command copied' })} />
      ) : null}
    </>
  )
}

/** The layer a taskboard's task page and menus are drawn in (see layer.ts). */
export const Layer = () => <div id={LAYER} className="layers" />
