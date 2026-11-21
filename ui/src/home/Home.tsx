// Whiteboards: every board, filtered from the Organize nav. The state is in homeMachine.ts and the
// core calls in homeCore.ts; this file renders and sends events.
import { useActorRef, useSelector } from '@xstate/react'
import { useMemo, type FormEvent } from 'react'
import { fromCallback, fromPromise } from 'xstate'
import type { BoardInfo } from '../board/core'
import { TagChips } from '../tags/TagChips'
import { TagInput } from '../tags/TagInput'
import type { TagRef } from '../tags/core'
import { flattenTree } from '../tags/tagOptions'
import { loadHome, runHomeCommand, watchChanges } from './homeCore'
import { homeMachine, type HomeCommand, type HomeEvent } from './homeMachine'
import { ALL_BOARDS, boardsFor, editedAgo, flattenTags, tagCount, type HomeData, type HomeFilter } from './homeList'
import './home.css'

const homeLogic = homeMachine.provide({
  actors: {
    load: fromPromise(() => loadHome()),
    run: fromPromise(({ input }) => runHomeCommand(input)),
    watch: fromCallback<HomeEvent>(({ sendBack }) => watchChanges(() => sendBack({ type: 'CHANGED' }))),
  },
})

const sameFilter = (a: HomeFilter, b: HomeFilter) => (a.kind === 'tag' && b.kind === 'tag' ? a.tagId === b.tagId : a.kind === b.kind)

function titleOf(filter: HomeFilter): string {
  if (filter.kind === 'pinned') return 'Pinned'
  if (filter.kind === 'untagged') return 'Untagged'
  if (filter.kind === 'archived') return 'Archived'
  if (filter.kind === 'tag') return `#${filter.path}`
  return 'All whiteboards'
}

/** The line shown when a filter lists nothing. Plain text, no illustration. */
function emptyText(filter: HomeFilter, data: HomeData): string {
  if (filter.kind === 'archived') return 'No archived whiteboards.'
  if (filter.kind === 'pinned') return 'Nothing pinned yet. Pin a whiteboard from its menu.'
  if (filter.kind === 'untagged') return 'Every whiteboard has a tag.'
  if (filter.kind === 'tag') return `No whiteboards tagged #${filter.path}.`
  if (data.boards.length > 0) return 'Every whiteboard is archived. Open Archived to restore one.'
  return 'No whiteboards yet. Start one with New whiteboard.'
}

const plural = (count: number, word: string) => `${count} ${count === 1 ? word : `${word}s`}`

export function Home({ openBoard, notice = '' }: { openBoard: (boardId: string) => void; notice?: string }) {
  const actor = useActorRef(homeLogic, { input: { openBoard } })
  const data = useSelector(actor, (state) => state.context.data)
  const filter = useSelector(actor, (state) => state.context.filter)
  const collapsed = useSelector(actor, (state) => state.context.collapsed)
  const menuFor = useSelector(actor, (state) => state.context.menuFor)
  const renamingId = useSelector(actor, (state) => state.context.renamingId)
  const error = useSelector(actor, (state) => state.context.error)
  const tagEditFor = useSelector(actor, (state) => state.context.tagEditFor)
  const busy = useSelector(actor, (state) => state.matches('running'))
  const send = (event: HomeEvent) => actor.send(event)

  const shown = boardsFor(data, filter)
  const now = data.loadedAt
  const allTags = useMemo(() => flattenTree(data.tags), [data.tags])
  const navItem = (target: HomeFilter, label: string, count: number) => (
    <button
      type="button"
      className="home-nav__item"
      aria-current={sameFilter(filter, target) ? 'page' : undefined}
      onClick={() => send({ type: 'FILTER', filter: target })}
    >
      {label}
      <span className="home-nav__count">{count}</span>
    </button>
  )

  return (
    <div className="home" data-home>
      <header className="home__header">
        <nav aria-label="Sections">
          <span className="home__section" aria-current="page">Whiteboards</span>
        </nav>
        <button type="button" className="home__create" disabled={busy} onClick={() => send({ type: 'COMMAND', command: { kind: 'create' } })}>
          New whiteboard
        </button>
      </header>

      <div className="home__body">
        <nav aria-label="Organize" className="home__nav">
          {navItem(ALL_BOARDS, 'All whiteboards', boardsFor(data, ALL_BOARDS).length)}
          {navItem({ kind: 'pinned' }, 'Pinned', boardsFor(data, { kind: 'pinned' }).length)}
          <p className="home-nav__heading">Tags</p>
          <ul className="home-nav__tags" aria-label="Tags">
            {flattenTags(data.tags, new Set(collapsed)).map(({ node, depth, expanded }) => {
              const target: HomeFilter = { kind: 'tag', tagId: node.id, path: node.path }
              return (
                <li key={node.id} className="home-nav__tag" style={{ paddingLeft: depth * 14 }}>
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
                    aria-current={sameFilter(filter, target) ? 'page' : undefined}
                    onClick={() => send({ type: 'FILTER', filter: target })}
                  >
                    <span className="home-nav__hash" aria-hidden="true">#</span>
                    {node.name}
                    <span className="home-nav__count">{tagCount(data, node.path)}</span>
                  </button>
                </li>
              )
            })}
          </ul>
          {navItem({ kind: 'untagged' }, 'Untagged', boardsFor(data, { kind: 'untagged' }).length)}
          {navItem({ kind: 'archived' }, 'Archived', boardsFor(data, { kind: 'archived' }).length)}
        </nav>

        <main className="home__main">
          <h1 className="home__title">{titleOf(filter)}</h1>
          {notice ? <output className="home__notice">{notice}</output> : null}
          {error ? <p className="home__error" role="alert">{error}</p> : null}
          {shown.length === 0 ? (
            <p className="home__empty">{emptyText(filter, data)}</p>
          ) : (
            <ul className="home-list" aria-label={titleOf(filter)}>
              {shown.map((board) => (
                <BoardRow
                  key={board.board_id}
                  board={board}
                  now={now}
                  tags={data.tagsByBoard.get(board.board_id) ?? []}
                  allTags={allTags}
                  editingTags={tagEditFor === board.board_id}
                  menuOpen={menuFor === board.board_id}
                  renaming={renamingId === board.board_id}
                  busy={busy}
                  onOpen={() => openBoard(board.board_id)}
                  onMenu={(open) => send({ type: 'MENU', boardId: open ? board.board_id : null })}
                  onRename={() => send({ type: 'RENAME_START', boardId: board.board_id })}
                  onEditTags={() => send({ type: 'TAGS_START', boardId: board.board_id })}
                  onTagsDone={() => send({ type: 'TAGS_CANCEL' })}
                  onCancelRename={() => send({ type: 'RENAME_CANCEL' })}
                  onCommand={(command) => send({ type: 'COMMAND', command })}
                />
              ))}
            </ul>
          )}
        </main>
      </div>
    </div>
  )
}

function BoardRow({
  board,
  now,
  tags,
  allTags,
  editingTags,
  menuOpen,
  renaming,
  busy,
  onOpen,
  onMenu,
  onRename,
  onEditTags,
  onTagsDone,
  onCancelRename,
  onCommand,
}: {
  board: BoardInfo
  now: number
  /** The board's direct tags. */
  tags: readonly TagRef[]
  /** Every active tag, flattened, for the tag input. */
  allTags: readonly TagRef[]
  editingTags: boolean
  menuOpen: boolean
  renaming: boolean
  busy: boolean
  onOpen: () => void
  onMenu: (open: boolean) => void
  onRename: () => void
  onEditTags: () => void
  onTagsDone: () => void
  onCancelRename: () => void
  onCommand: (command: HomeCommand) => void
}) {
  const archived = board.archived_at !== null
  const submitRename = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = new FormData(event.currentTarget).get('title')
    onCommand({ kind: 'rename', boardId: board.board_id, title: typeof value === 'string' ? value.trim() : '' })
  }
  return (
    <li className="home-row">
      {renaming ? (
        <form className="home-row__rename" onSubmit={submitRename}>
          <input
            name="title"
            aria-label="Whiteboard name"
            defaultValue={board.title}
            ref={(element) => element?.select()}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onCancelRename()
            }}
          />
          <button type="submit" disabled={busy}>Save</button>
          <button type="button" onClick={onCancelRename}>Cancel</button>
        </form>
      ) : (
        <button type="button" className="home-row__open" onClick={onOpen}>
          <span className="home-row__thumb" aria-hidden="true">
            <span className="home-row__shape home-row__shape--a" />
            <span className="home-row__shape home-row__shape--b" />
          </span>
          <span className="home-row__text">
            <span className="home-row__name">
              {board.title}
              {board.pinned ? <span className="home-row__pin">Pinned</span> : null}
              {archived ? <span className="home-row__pin">Archived</span> : null}
            </span>
            <span className="home-row__meta">
              {plural(board.node_count, 'node')} · {editedAgo(board.updated_at, now)}
            </span>
          </span>
        </button>
      )}
      {renaming ? null : (
        <div className="home-row__menu-wrap">
          <button
            type="button"
            className="home-row__menu"
            aria-label={`Options for ${board.title}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => onMenu(!menuOpen)}
          >
            ⋯
          </button>
          {menuOpen ? (
            <>
              <div className="home-menu-backdrop" aria-hidden="true" onClick={() => onMenu(false)} />
              <div
                role="menu"
                tabIndex={-1}
                aria-label="Whiteboard options"
                className="home-menu"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') onMenu(false)
                }}
              >
                <button type="button" role="menuitem" onClick={onRename}>Rename</button>
                <button type="button" role="menuitem" disabled={busy} onClick={onEditTags}>
                  Edit tags <span aria-hidden="true">›</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={busy}
                  onClick={() => onCommand({ kind: 'pin', boardId: board.board_id, pinned: !board.pinned })}
                >
                  {board.pinned ? 'Unpin' : 'Pin'}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={busy}
                  onClick={() => onCommand({ kind: 'duplicate', boardId: board.board_id })}
                >
                  Duplicate
                </button>
                <hr className="home-menu__divider" />
                <button
                  type="button"
                  role="menuitem"
                  disabled={busy}
                  onClick={() => onCommand({ kind: 'archive', boardId: board.board_id, archived: !archived })}
                >
                  {archived ? 'Unarchive' : 'Archive'}
                </button>
              </div>
            </>
          ) : null}
        </div>
      )}
      {renaming ? null : (
        <div className="home-row__tags">
          <TagChips
            tags={tags}
            label={`Tags of ${board.title}`}
            {...(editingTags ? { onRemove: (tag: TagRef) => onCommand({ kind: 'untag', boardId: board.board_id, tagId: tag.id }) } : {})}
          />
          {editingTags ? (
            <TagInput
              tags={allTags}
              applied={tags}
              label={`Add tag to ${board.title}`}
              onChoose={(tag) => onCommand({ kind: 'tag', boardId: board.board_id, tagId: tag.id })}
              onCancel={onTagsDone}
            />
          ) : null}
        </div>
      )}
    </li>
  )
}
