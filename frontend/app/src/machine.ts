import type { MorganClient } from '@morgan/client'
import { Morgan } from '@morgan/client'
import { assign, enqueueActions, raise, sendTo, setup } from 'xstate'

import { archiveBoard, askAgain, boardId, copyText, createBoard, listBoards, listen, message, openBoard, renameBoard, sendNote, undoChange } from './actors'
import type { AppContext, AppEvent } from './appTypes'
import { children } from './children'
import { TOAST_MS } from './appTypes'
import { request } from './finder/rows'
import { followHistory, hotkeys, mailKeys, remember } from './navigation'
import { arrive, copyInput, shelf, createInput, renameInput, sendInput, taskboardInput, whiteboardInput } from './inputs'

export type { AppContext, AppEvent, Toast } from './appTypes'
export { TOAST_MS }

const notify = (text: string) => ({ type: 'notify', params: { text } }) as const

/** Home, the mail screen and Projects open a board, or a board's address. */
const toBoard = { open: { target: 'board', actions: 'show' }, openAddress: { guard: 'isBoardAddress', target: 'board', actions: 'showAddress' } } as const

export const appMachine = setup({
  types: {
    context: {} as AppContext,
    events: {} as AppEvent,
    input: {} as { client: MorganClient },
  },
  actions: {
    show: assign(({ event }) => (event.type === 'open' ? { boardId: event.id, naming: false, focus: event.note ?? null } : {})),
    showAddress: assign(({ event }) => (event.type === 'openAddress' ? { boardId: boardId(event.uri), naming: false, focus: null } : {})),
    leaveBoard: assign({ boardId: null, current: null, naming: false, focus: null }),
    remember: ({ context }) => remember({ board: context.boardId, note: context.focus }),
    /** Does what the row chosen in ⌘K says. */
    follow: enqueueActions(({ event, enqueue }) => {
      if (event.type !== 'found') return
      const ask = request(event.action)
      if (ask.to === 'board') enqueue.sendTo('whiteboard', ask.event)
      else enqueue.raise(ask.event)
    }),
    keepToast: assign(({ event }) => (event.type === 'toast' ? { toast: { ...event, changes: event.changes ?? [] } } : {})),
    notify: raise((_, params: { text: string }) => ({ type: 'toast' as const, text: params.text })),
    toMail: sendTo('mail', ({ event }) => (event.type === 'mail' ? event.event : { type: 'heard' as const })),
    toProjects: sendTo('projects', ({ event }) => (event.type === 'projects' ? event.event : { type: 'heard' as const })),
  },
  actors: { listen, listBoards, openBoard, createBoard, archiveBoard, renameBoard, sendNote, undoChange, copyText, ...children, followHistory, hotkeys, mailKeys },
  guards: {
    showsChangedBoard: ({ context, event }) =>
      event.type === 'changed' && context.boardId != null && event.boards.includes(context.boardId),
    isBoardAddress: ({ event }) => event.type === 'openAddress' && boardId(event.uri) != null,
  },
}).createMachine({
  id: 'app',
  type: 'parallel',
  context: ({ input }) => ({
    morgan: new Morgan(input.client),
    boards: [],
    thumbs: {},
    loaded: false,
    boardId: null,
    current: null,
    toast: null,
    picking: false,
    sidebar: true,
    naming: false,
    connecting: false,
    focus: null,
  }),
  invoke: [
    { src: 'listen', input: ({ context }) => ({ client: context.morgan.client }) },
    { id: 'agents', src: 'agents', input: ({ context }) => ({ morgan: context.morgan }) },
    { id: 'addenda', src: 'addenda', input: ({ context }) => ({ morgan: context.morgan }) },
    { id: 'markdown', src: 'markdown', input: ({ context }) => ({ morgan: context.morgan }) },
    { id: 'mail', src: 'mail', input: ({ context }) => ({ morgan: context.morgan }) },
    { id: 'projects', src: 'projects', input: ({ context }) => ({ morgan: context.morgan }) },
    { src: 'followHistory' },
    { src: 'hotkeys' },
  ],
  on: {
    changed: [
      { guard: 'showsChangedBoard', actions: [raise({ type: 'refresh' }), raise({ type: 'reloadBoard' })] },
      { actions: raise({ type: 'refresh' }) },
    ],
    reconnected: { actions: [raise({ type: 'refresh' }), raise({ type: 'reloadBoard' })] },
    toggleSidebar: { actions: assign({ sidebar: ({ context }) => !context.sidebar }) },
    newBoard: { actions: assign({ picking: true }) },
    cancelNew: { actions: assign({ picking: false }) },
    editTitle: { actions: assign({ naming: true }) },
    connectAgent: { actions: assign({ connecting: true }) },
    closeConnect: { actions: assign({ connecting: false }) },
    navigate: [
      { guard: ({ event }) => event.board == null, actions: raise({ type: 'home' }) },
      { actions: raise(({ event }) => ({ type: 'open' as const, id: event.board ?? '', note: event.note ?? undefined })) },
    ],
  },
  states: {
    boards: {
      initial: 'loading',
      states: {
        loading: {
          on: { refresh: { target: 'loading', reenter: true } },
          invoke: {
            src: 'listBoards',
            input: ({ context }) => ({ morgan: context.morgan }),
            onDone: { target: 'ready', actions: assign(({ event }) => ({ ...shelf(event.output), loaded: true })) },
            onError: { target: 'ready', actions: notify('Could not reach Morgan') },
          },
        },
        ready: { on: { refresh: 'loading' } },
      },
    },
    screen: {
      initial: 'home',
      on: { home: '.home', mail: { target: '.mail', actions: 'toMail' }, projects: { target: '.projects', actions: 'toProjects' } },
      states: {
        home: { entry: ['leaveBoard', 'remember'], on: toBoard },
        mail: {
          entry: ['leaveBoard', 'remember'], invoke: { src: 'mailKeys' },
          on: { ...toBoard, mailKey: { actions: sendTo('mail', ({ event }) => ({ type: 'key' as const, key: event.key })) } },
        },
        projects: { entry: ['leaveBoard', 'remember'], on: toBoard },
        board: {
          initial: 'loading',
          entry: 'remember',
          invoke: [
            { id: 'whiteboard', src: 'whiteboard', input: whiteboardInput },
            { id: 'taskboard', src: 'taskboard', input: taskboardInput },
          ],
          on: {
            reloadBoard: '.loading',
            // A write in a stack of addenda goes on the whiteboard's ⌘Z.
            remember: { actions: sendTo('whiteboard', ({ event }) => event) },
            open: { target: 'board', reenter: true, actions: 'show' },
            openAddress: { guard: 'isBoardAddress', target: 'board', reenter: true, actions: 'showAddress' },
          },
          states: {
            loading: {
              invoke: {
                src: 'openBoard',
                input: ({ context }) => ({ morgan: context.morgan, id: context.boardId ?? '' }),
                onDone: {
                  target: 'ready',
                  actions: [
                    assign({ current: ({ event }) => event.output }),
                    sendTo('whiteboard', ({ event }) => ({ type: 'content' as const, content: event.output })),
                    sendTo('taskboard', ({ event }) => ({ type: 'content' as const, content: event.output })),
                  ],
                },
                onError: { target: '#app.screen.home' },
              },
            },
            ready: {},
          },
        },
      },
    },
    work: {
      initial: 'idle',
      states: {
        idle: {
          on: {
            create: { target: 'creating', actions: assign({ picking: false }) },
            remove: 'removing',
            rename: { target: 'renaming', actions: assign({ naming: false }) },
            undo: 'undoing',
            copyAddress: 'copying',
            copyText: 'copying',
            sendNote: 'sending',
          },
        },
        sending: {
          invoke: {
            src: 'sendNote',
            input: sendInput,
            onDone: { target: 'idle', actions: enqueueActions(({ event, enqueue }) => { for (const next of arrive(event.output)) enqueue.raise(next) }) },
            onError: { target: 'idle', actions: raise(({ event }) => ({ type: 'toast', text: message(event.error) })) },
          },
        },
        creating: {
          invoke: {
            src: 'createBoard',
            input: createInput,
            onDone: {
              target: 'idle',
              actions: [raise(({ event }) => ({ type: 'open', id: event.output.value.id })), raise({ type: 'editTitle' })],
            },
            onError: { target: 'idle', actions: notify('Could not create the board') },
          },
        },
        removing: {
          entry: assign({
            boards: ({ context, event }) => context.boards.filter((board) => event.type !== 'remove' || board.id !== event.id),
          }),
          invoke: {
            src: 'archiveBoard',
            input: ({ context, event }) => ({ morgan: context.morgan, id: event.type === 'remove' ? event.id : '' }),
            onDone: {
              target: 'idle',
              actions: raise(({ event }) => ({ type: 'toast', text: 'Board removed', changes: [event.output.change.id] })),
            },
            onError: { target: 'idle', actions: [notify('Could not remove the board'), raise({ type: 'refresh' })] },
          },
        },
        renaming: { invoke: { src: 'renameBoard', input: renameInput, onDone: 'idle', onError: { target: 'idle', actions: notify('Could not rename the board') } } },
        undoing: {
          invoke: {
            src: 'undoChange',
            input: ({ context }) => ({ morgan: context.morgan, changes: context.toast?.changes ?? [], ...context.toast }),
            // Items edited since the work: the notice asks again (askAgain), and the second press reverts all of it.
            onDone: [{ guard: ({ event }) => event.output.conflicts.length > 0, actions: raise(({ context }) => askAgain(context.toast)), target: 'idle' }, { target: 'idle', actions: raise({ type: 'dismissToast' }) }],
            onError: { target: 'idle', actions: raise(({ event }) => ({ type: 'toast', text: message(event.error) })) },
          },
        },
        copying: {
          invoke: {
            src: 'copyText',
            input: copyInput,
            onDone: { target: 'idle', actions: raise(({ event }) => ({ type: 'toast' as const, text: event.output })) },
            onError: { target: 'idle', actions: notify('Could not copy') },
          },
        },
      },
    },
    finder: {
      initial: 'closed',
      states: {
        closed: { on: { find: 'open' } },
        open: {
          invoke: {
            id: 'finder',
            src: 'finder',
            input: ({ context }) => ({ morgan: context.morgan, boards: context.boards, here: { board: context.current?.board ?? null } }),
          },
          on: { find: 'closed', closeFind: 'closed', found: { target: 'closed', actions: 'follow' } },
        },
      },
    },
    settings: {
      initial: 'closed',
      states: {
        closed: { on: { openSettings: 'open' } },
        open: { invoke: { id: 'settings', src: 'settings', input: ({ context }) => ({ morgan: context.morgan }) }, on: { openSettings: 'closed', closeSettings: 'closed' } },
      },
    },
    notice: {
      initial: 'hidden',
      on: { dismissToast: { target: '.hidden', actions: assign({ toast: null }) } },
      states: {
        hidden: { on: { toast: { target: 'shown', actions: 'keepToast' } } },
        shown: {
          on: { toast: { target: 'shown', reenter: true, actions: 'keepToast' } },
          after: { [TOAST_MS]: { target: 'hidden', actions: assign({ toast: null }) } },
        },
      },
    },
  },
})
