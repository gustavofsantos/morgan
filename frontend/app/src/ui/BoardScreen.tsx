import type { BoardContent } from '@morgan/protocol'

import { LinkIcon, SidebarIcon } from './icons'

interface Props {
  content: BoardContent | null
  naming: boolean
  onToggleSidebar: () => void
  onEditTitle: () => void
  onRename: (title: string) => void
  onCopyAddress: () => void
}

function Title({ title, naming, onEditTitle, onRename }: { title: string } & Pick<Props, 'naming' | 'onEditTitle' | 'onRename'>) {
  if (!naming) {
    return <button type="button" className="title-text" aria-label="Renomear o quadro" onClick={onEditTitle}>{title}</button>
  }
  const isNew = title === 'Sem título'
  return (
    <input
      className="title-input"
      aria-label="Nome do quadro"
      autoFocus
      defaultValue={isNew ? '' : title}
      placeholder="Sem título"
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => onRename(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          event.currentTarget.value = isNew ? '' : title
          event.currentTarget.blur()
        }
      }}
    />
  )
}

export function BoardScreen({ content, naming, onToggleSidebar, onEditTitle, onRename, onCopyAddress }: Props) {
  if (content == null) return null
  const { board, notes } = content
  return (
    <main>
      <div className="float pill title-pill">
        <button type="button" className="icon-button" aria-label="Mostrar ou esconder o menu" onClick={onToggleSidebar}>
          <SidebarIcon />
        </button>
        <Title key={`${board.id}${String(naming)}`} title={board.title} naming={naming} onEditTitle={onEditTitle} onRename={onRename} />
        <button type="button" className="icon-button" aria-label="Copiar endereço" title="Copiar endereço" onClick={onCopyAddress}>
          <LinkIcon />
        </button>
      </div>
      {notes.length === 0 ? (
        <p className="board-empty">Quadro vazio. As notas chegam na próxima etapa;<br />por enquanto, copie o endereço e entregue a um agente.</p>
      ) : null}
    </main>
  )
}
