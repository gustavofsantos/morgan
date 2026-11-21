// Knowledge: every doc and post-it across boards, filtered from the left nav and the search box,
// with a preview of the selected item. The state is in knowledgeMachine.ts and the core calls in
// knowledgeCore.ts; this file renders and sends events.
import { useActorRef, useSelector } from '@xstate/react'
import { fromCallback, fromPromise } from 'xstate'
import { flattenTags, editedAgo } from '../home/homeList'
import { watchChanges } from '../home/homeCore'
import { SectionNav } from '../home/SectionNav'
import { TagChips } from '../tags/TagChips'
import { navIndentPx } from '../tags/tagLabel'
import {
  boardsOf,
  isFiltered,
  kindCount,
  kindLabel,
  loadKnowledge,
  placeContent,
  tagCount,
  unplacedCount,
  type KnowledgeData,
  type KnowledgeFilters,
  type KnowledgeItem,
  type KnowledgeKind,
} from './knowledgeCore'
import { knowledgeMachine, type KnowledgeEvent, type PlaceRequest } from './knowledgeMachine'
import '../home/home.css'
import './knowledge.css'

const knowledgeLogic = knowledgeMachine.provide({
  actors: {
    load: fromPromise(({ input }) => loadKnowledge(input)),
    place: fromPromise(async ({ input }) => {
      await placeContent(input.boardId, input.contentId)
    }),
    watch: fromCallback<KnowledgeEvent>(({ sendBack }) => watchChanges(() => sendBack({ type: 'CHANGED' }))),
  },
})

/** The error text without the `Error: ` prefix that `String(error)` adds. */
const plainError = (message: string) => message.replace(/^Error: /, '')

const KINDS: { kind: KnowledgeKind; label: string }[] = [
  { kind: 'postit', label: 'Notes' },
  { kind: 'doc', label: 'Documents' },
]

function titleOf(filters: KnowledgeFilters, data: KnowledgeData): string {
  if (filters.archived) return 'Archived'
  if (filters.tag) return `#${filters.tag.path}`
  if (filters.kind) return filters.kind === 'doc' ? 'Documents' : 'Notes'
  const placement = filters.placement
  if (placement.kind === 'unplaced') return 'Not on any board'
  if (placement.kind === 'board') {
    const board = data.boards.find((candidate) => candidate.board_id === placement.boardId)
    return `On ${board?.title ?? 'a board'}`
  }
  const text = filters.text.trim()
  return text === '' ? 'Everything' : `Matching “${text}”`
}

export function Knowledge({ openBoard, goHome }: { openBoard: (boardId: string) => void; goHome: () => void }) {
  const actor = useActorRef(knowledgeLogic)
  const data = useSelector(actor, (state) => state.context.data)
  const filters = useSelector(actor, (state) => state.context.filters)
  const collapsed = useSelector(actor, (state) => state.context.collapsed)
  const selectedId = useSelector(actor, (state) => state.context.selectedId)
  const error = useSelector(actor, (state) => state.context.error)
  const notice = useSelector(actor, (state) => state.context.notice)
  const placing = useSelector(actor, (state) => state.matches('placing'))
  const send = (event: KnowledgeEvent) => actor.send(event)
  // A list that never loaded has no data to show, so the load failure replaces the list.
  const neverLoaded = data.loadedAt === 0 && error !== ''
  const selected = data.items.find((item) => item.content_id === selectedId) ?? null
  const activeBoards = data.boards.filter((board) => board.archived_at === null)
  const nothingFiltered = !isFiltered(filters)

  const navItem = (label: string, count: number | null, current: boolean, onClick: () => void) => (
    <button type="button" className="home-nav__item" aria-current={current ? 'page' : undefined} onClick={onClick}>
      {label}
      {count === null ? null : <span className="home-nav__count">{count}</span>}
    </button>
  )

  return (
    <div className="home knowledge" data-knowledge>
      <header className="home__header">
        <SectionNav current="knowledge" onNavigate={goHome} />
        <label className="knowledge__search">
          <span className="visually-hidden">Search notes and documents</span>
          <input
            type="search"
            placeholder="Search notes and documents"
            value={filters.text}
            onChange={(event) => send({ type: 'TEXT', text: event.currentTarget.value })}
          />
        </label>
      </header>

      <div className="home__body">
        <nav aria-label="Filters" className="home__nav">
          {navItem('Everything', data.all.length, nothingFiltered, () => send({ type: 'EVERYTHING' }))}
          <p className="home-nav__heading">Tags</p>
          <ul className="home-nav__tags" aria-label="Tags">
            {flattenTags(data.tags, new Set(collapsed)).map(({ node, depth, expanded }) => (
              <li key={node.id} className="home-nav__tag" style={{ paddingLeft: navIndentPx(depth) }}>
                {node.children.length > 0 ? (
                  <button
                    type="button"
                    className="home-nav__twist"
                    aria-expanded={expanded}
                    aria-label={`${expanded ? 'Collapse' : 'Expand'} ${node.name}`}
                    onClick={() => send({ type: 'TOGGLE_TAG', tagId: node.id })}
                  >
                    {expanded ? '▾' : '▸'}
                  </button>
                ) : (
                  <span className="home-nav__twist" aria-hidden="true" />
                )}
                <button
                  type="button"
                  className="home-nav__item home-nav__item--tag"
                  aria-current={filters.tag?.id === node.id ? 'page' : undefined}
                  onClick={() =>
                    send({ type: 'FILTER', filters: { tag: filters.tag?.id === node.id ? null : { id: node.id, path: node.path } } })
                  }
                >
                  <span className="home-nav__hash" aria-hidden="true">#</span>
                  <span className="home-nav__name" title={node.path}>{node.name}</span>
                  <span className="home-nav__count">{tagCount(data.all, node.path)}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="home-nav__heading">Kind</p>
          {KINDS.map(({ kind, label }) => (
            <div key={kind}>
              {navItem(label, kindCount(data.all, kind), filters.kind === kind, () =>
                send({ type: 'FILTER', filters: { kind: filters.kind === kind ? null : kind } }),
              )}
            </div>
          ))}
          <p className="home-nav__heading">Placement</p>
          {navItem('Not on any board', unplacedCount(data.all), filters.placement.kind === 'unplaced', () =>
            send({ type: 'FILTER', filters: { placement: filters.placement.kind === 'unplaced' ? { kind: 'any' } : { kind: 'unplaced' } } }),
          )}
          <label className="knowledge__board-filter">
            <span className="visually-hidden">On board</span>
            <select
              value={filters.placement.kind === 'board' ? filters.placement.boardId : ''}
              onChange={(event) => {
                const boardId = event.currentTarget.value
                send({ type: 'FILTER', filters: { placement: boardId === '' ? { kind: 'any' } : { kind: 'board', boardId } } })
              }}
            >
              <option value="">On any board</option>
              {activeBoards.map((board) => (
                <option key={board.board_id} value={board.board_id}>On {board.title}</option>
              ))}
            </select>
          </label>
          <hr className="home-menu__divider" />
          {navItem('Archived', null, filters.archived, () => send({ type: 'FILTER', filters: { archived: !filters.archived } }))}
        </nav>

        <main className="home__main knowledge__main">
          <h1 className="home__title">{titleOf(filters, data)}</h1>
          {notice ? <output className="home__notice">{notice}</output> : null}
          {error && !neverLoaded ? <p className="home__error" role="alert">{plainError(error)}</p> : null}
          {neverLoaded ? (
            <div className="home-empty home-empty--error" role="alert">
              <p className="home-empty__text">Notes and documents could not be read.</p>
              <p className="home-empty__detail">{plainError(error)}</p>
              <button type="button" className="home-empty__action" onClick={() => send({ type: 'RETRY' })}>
                Try again
              </button>
            </div>
          ) : data.items.length === 0 && data.loadedAt !== 0 ? (
            <EmptyList library={data.all.length} filtered={!nothingFiltered} onEverything={() => send({ type: 'EVERYTHING' })} />
          ) : (
            <table className="knowledge-table" aria-label={titleOf(filters, data)}>
              <thead>
                <tr>
                  <th scope="col">Title</th>
                  <th scope="col">Tags</th>
                  <th scope="col">Boards</th>
                  <th scope="col">Last edit</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <Row
                    key={item.content_id}
                    item={item}
                    data={data}
                    selected={item.content_id === selectedId}
                    onSelect={() => send({ type: 'SELECT', contentId: item.content_id })}
                  />
                ))}
              </tbody>
            </table>
          )}
        </main>

        {selected ? (
          <Preview
            item={selected}
            data={data}
            openBoard={openBoard}
            placing={placing}
            onPlace={(request) => send({ type: 'PLACE', ...request })}
            onClose={() => send({ type: 'SELECT', contentId: null })}
          />
        ) : null}
      </div>
    </div>
  )
}

function EmptyList({ library, filtered, onEverything }: { library: number; filtered: boolean; onEverything: () => void }) {
  if (library === 0 && !filtered) {
    return (
      <div className="home-empty">
        <p className="home-empty__text">No notes or documents yet. Add them on a whiteboard.</p>
      </div>
    )
  }
  return (
    <div className="home-empty">
      <p className="home-empty__text">Nothing matches.</p>
      <button type="button" className="home-empty__action" onClick={onEverything}>
        Show everything
      </button>
    </div>
  )
}

function KindIcon({ kind }: { kind: KnowledgeKind }) {
  return (
    <span className="knowledge-row__kind">
      <span className="visually-hidden">{kindLabel(kind)}</span>
      {kind === 'doc' ? (
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 256 256" fill="currentColor">
          <path d="M213.66,82.34l-56-56A8,8,0,0,0,152,24H56A16,16,0,0,0,40,40V216a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V88A8,8,0,0,0,213.66,82.34ZM160,51.31,188.69,80H160ZM200,216H56V40h88V88a8,8,0,0,0,8,8h48V216Z" />
        </svg>
      ) : (
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 256 256" fill="currentColor">
          <path d="M208,32H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H156.69A15.86,15.86,0,0,0,168,219.31L219.31,168A15.86,15.86,0,0,0,224,156.69V48A16,16,0,0,0,208,32ZM48,48H208V152H160a8,8,0,0,0-8,8v48H48ZM196.69,168,168,196.69V168Z" />
        </svg>
      )}
    </span>
  )
}

const untitled = (item: KnowledgeItem) => item.title.trim() || (item.kind === 'doc' ? 'Untitled document' : 'Empty note')

function Row({ item, data, selected, onSelect }: { item: KnowledgeItem; data: KnowledgeData; selected: boolean; onSelect: () => void }) {
  const boards = boardsOf(item, data.boards)
  const boardNames = boards.map((board) => board.title).join(', ')
  return (
    <tr className={selected ? "knowledge-row knowledge-row--selected" : "knowledge-row"}>
      <td className="knowledge-row__title-cell">
        <button type="button" className="knowledge-row__open" onClick={onSelect}>
          <KindIcon kind={item.kind} />
          <span className="knowledge-row__title" title={untitled(item)}>{untitled(item)}</span>
        </button>
      </td>
      <td className="knowledge-row__tags">
        <TagChips tags={item.tags} label={`Tags of ${untitled(item)}`} />
      </td>
      <td className="knowledge-row__boards" title={boardNames}>
        {boards.length === 0 ? <span className="knowledge-row__none">No board</span> : boardNames}
      </td>
      <td className="knowledge-row__edited">{editedAgo(item.updated_at, data.loadedAt)}</td>
    </tr>
  )
}

function Preview({
  item,
  data,
  openBoard,
  placing,
  onPlace,
  onClose,
}: {
  item: KnowledgeItem
  data: KnowledgeData
  openBoard: (boardId: string) => void
  placing: boolean
  onPlace: (request: PlaceRequest) => void
  onClose: () => void
}) {
  const boards = boardsOf(item, data.boards)
  // Active boards the item is not on yet: placing it again on a board it sits on is rarely meant.
  const targets = data.boards.filter((board) => board.archived_at === null && !boards.some((on) => on.board_id === board.board_id))
  return (
    <aside className="knowledge-preview" aria-label="Preview">
      <div className="knowledge-preview__top">
        <span className="knowledge-preview__kind">
          {kindLabel(item.kind)}
          {item.archived_at === null ? '' : ' · Archived'}
        </span>
        <button type="button" className="knowledge-preview__close" aria-label="Close preview" onClick={onClose}>
          ×
        </button>
      </div>
      <h2 className="knowledge-preview__title">{untitled(item)}</h2>
      <div className="knowledge-preview__section">
        <span className="knowledge-preview__heading">Tags</span>
        {item.tags.length === 0 ? (
          <span className="knowledge-preview__muted">No tags</span>
        ) : (
          <TagChips tags={item.tags} label={`Tags of ${untitled(item)}`} />
        )}
      </div>
      <div className="knowledge-preview__section">
        <span className="knowledge-preview__heading">On boards</span>
        {boards.length === 0 ? (
          <span className="knowledge-preview__muted">Not on any board</span>
        ) : (
          <ul className="knowledge-preview__boards">
            {boards.map((board) => (
              <li key={board.board_id}>
                <button type="button" onClick={() => openBoard(board.board_id)}>
                  {board.title}
                  {board.archived_at === null ? '' : ' (archived)'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {targets.length > 0 ? (
        <form
          className="knowledge-preview__place"
          onSubmit={(event) => {
            event.preventDefault()
            const boardId = new FormData(event.currentTarget).get('board')
            const board = targets.find((target) => target.board_id === boardId)
            if (board) onPlace({ contentId: item.content_id, boardId: board.board_id, boardTitle: board.title })
          }}
        >
          <label>
            <span className="knowledge-preview__heading">Place on a board…</span>
            <select name="board" key={item.content_id} defaultValue={targets[0]?.board_id}>
              {targets.map((board) => (
                <option key={board.board_id} value={board.board_id}>{board.title}</option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={placing}>Place</button>
        </form>
      ) : null}
    </aside>
  )
}
