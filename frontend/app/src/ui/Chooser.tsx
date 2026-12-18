import type { Layout } from '@morgan/protocol'

import { TaskboardIcon, WhiteboardIcon } from './icons'

interface Props { onPick: (layout: Layout) => void; onCancel: () => void }

/** A coloured box in percent of the thumbnail: [left, top, width, height]. */
const box = ([left, top, width, height]: number[], background: string) =>
  ({ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%`, background })

const column = 'rgba(255,255,255,.8)'

export function Chooser({ onPick, onCancel }: Props) {
  return (
    <>
      <button type="button" className="scrim" aria-label="Fechar" onClick={onCancel} />
      <div role="dialog" aria-label="Novo quadro" className="float chooser"
        onKeyDown={(event) => { if (event.key === 'Escape') onCancel() }}>
        <span className="hint">Novo quadro</span>
        <button type="button" className="kind" autoFocus onClick={() => onPick('whiteboard')}>
          <span className="kind-thumb" aria-hidden="true">
            <i style={box([10, 16, 34, 40], '#FFF0A8')} /><i style={box([52, 30, 34, 44], '#CBE2FA')} />
          </span>
          <span>
            <span className="kind-name"><WhiteboardIcon />Whiteboard</span>
            <span className="kind-text">Notas soltas numa parede. Para pensar, desenhar e juntar ideias.</span>
          </span>
        </button>
        <button type="button" className="kind" onClick={() => onPick('taskboard')}>
          <span className="kind-thumb" aria-hidden="true">
            <i style={box([8, 12, 24, 76], column)} /><i style={box([38, 12, 24, 76], column)} /><i style={box([68, 12, 24, 76], column)} />
            <i style={box([11, 20, 18, 16], '#FFF0A8')} /><i style={box([41, 20, 18, 16], '#CFEFC4')} />
          </span>
          <span>
            <span className="kind-name"><TaskboardIcon />Taskboard</span>
            <span className="kind-text">As mesmas notas, em colunas: Maybe, Doing e Done, e as que você criar.</span>
          </span>
        </button>
        <span className="hint">Escolher cria o quadro na hora; o nome vem em seguida.</span>
      </div>
    </>
  )
}
