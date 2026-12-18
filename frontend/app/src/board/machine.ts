import type { Morgan } from '@morgan/client'
import { assign, enqueueActions, sendParent, setup } from 'xstate'

import { reduce } from './reduce'
import type { Camera, Size, WhiteboardContext, WhiteboardEvent } from './types'
import type { Written } from './writes'
import { failed, runWrite, written } from './writes'

export interface WhiteboardInput {
  morgan: Morgan
  boardId: string
  viewport: Size
  camera: Camera | null
  /** A note to go to as soon as the board opens. */
  focus?: string | null
}

/** How long a note found by a search pulses. */
export const PULSE_MS = 2000

type Ctx = WhiteboardContext
const cameraKey = (board: string) => `morgan.camera.${board}`

/** The view of each board is kept on this computer, so a board opens where it was left. */
export function savedCamera(board: string): Camera | null {
  try {
    const raw = globalThis.localStorage?.getItem(cameraKey(board))
    return raw == null ? null : (JSON.parse(raw) as Camera)
  } catch {
    return null
  }
}

export const whiteboardMachine = setup({
  types: {
    context: {} as Ctx,
    events: {} as WhiteboardEvent,
    input: {} as WhiteboardInput,
  },
  actors: { runWrite },
  actions: {
    reduce: assign(({ context, event }) => reduce(context, event)),
    saveCamera: ({ context }) => {
      try {
        globalThis.localStorage?.setItem(cameraKey(context.boardId), JSON.stringify(context.camera))
      } catch {
        // A full or missing storage only loses the view.
      }
    },
  },
  guards: {
    hasWrites: ({ context }) => context.queue.length > 0,
  },
}).createMachine({
  id: 'whiteboard',
  type: 'parallel',
  context: ({ input }) => ({
    morgan: input.morgan,
    boardId: input.boardId,
    board: null,
    notes: {},
    lines: [],
    pending: {},
    camera: input.camera ?? { x: input.viewport.w / 2, y: input.viewport.h / 2, zoom: 1 },
    placed: input.camera != null,
    viewport: input.viewport,
    heights: {},
    selected: null,
    draft: null,
    lastColor: 'yellow',
    gesture: null,
    space: false,
    pointer: { x: 0, y: 0 },
    undo: [],
    redo: [],
    queue: [],
    ids: {},
    clip: null,
    focus: input.focus ?? null,
    pulse: null,
    diagrams: [],
    choosing: null,
    connect: null,
    notation: null,
    creating: null,
    confirm: null,
  }),
  states: {
    wall: {
      on: {
        // Every event is a pure reducer (reduce.ts); the view's moves are also kept on disk.
        content: { actions: 'reduce' },
        resized: { actions: 'reduce' },
        measured: { actions: 'reduce' },
        pressEmpty: { actions: 'reduce' },
        doubleEmpty: { actions: 'reduce' },
        pressNote: { actions: 'reduce' },
        doubleNote: { actions: 'reduce' },
        pressResize: { actions: 'reduce' },
        pressHandle: { actions: 'reduce' },
        pressLine: { actions: 'reduce' },
        move: { actions: 'reduce' },
        type: { actions: 'reduce' },
        color: { actions: 'reduce' },
        finish: { actions: 'reduce' },
        below: { actions: 'reduce' },
        edit: { actions: 'reduce' },
        remove: { actions: 'reduce' },
        confirmRemove: { actions: 'reduce' },
        addNote: { actions: 'reduce' },
        copy: { actions: 'reduce' },
        paste: { actions: 'reduce' },
        undo: { actions: 'reduce' },
        redo: { actions: 'reduce' },
        remember: { actions: 'reduce' },
        space: { actions: 'reduce' },
        release: { actions: ['reduce', 'saveCamera'] },
        wheel: { actions: ['reduce', 'saveCamera'] },
        zoom: { actions: ['reduce', 'saveCamera'] },
        zoomReset: { actions: ['reduce', 'saveCamera'] },
        fit: { actions: ['reduce', 'saveCamera'] },
        enter: { actions: 'reduce' },
        choose: { actions: 'reduce' },
        leave: { actions: 'reduce' },
        connect: { actions: 'reduce' },
        pick: { actions: 'reduce' },
        arrow: { actions: 'reduce' },
        escape: { actions: 'reduce' },
        notation: { actions: 'reduce' },
        notationChange: { actions: 'reduce' },
        renameDiagram: { actions: 'reduce' },
        pressFrame: { actions: 'reduce' },
        startDiagram: { actions: 'reduce' },
        editDiagramForm: { actions: 'reduce' },
        createDiagram: { actions: 'reduce' },
        cancelDiagram: { actions: 'reduce' },
      },
    },
    pulse: {
      initial: 'off',
      states: {
        off: { always: { guard: ({ context }) => context.pulse != null, target: 'on' } },
        on: { after: { [PULSE_MS]: { target: 'off', actions: assign({ pulse: null }) } } },
      },
    },
    writes: {
      initial: 'idle',
      states: {
        idle: { always: { guard: 'hasWrites', target: 'writing' } },
        writing: {
          invoke: {
            src: 'runWrite',
            input: ({ context }) => ({
              morgan: context.morgan, boardId: context.boardId, write: context.queue[0],
              ids: context.ids, undo: context.undo, redo: context.redo,
            }),
            onDone: {
              target: 'idle',
              actions: [
                enqueueActions(({ context, event, enqueue }) => {
                  const toast = notice(context, event.output)
                  if (toast != null) enqueue.sendParent(toast)
                }),
                assign(({ context, event }) => written(context, event.output)),
              ],
            },
            onError: {
              target: 'idle',
              actions: [
                sendParent({ type: 'toast', text: 'Could not save the change' }),
                sendParent({ type: 'reloadBoard' }),
                assign(({ context }) => failed(context)),
              ],
            },
          },
        },
      },
    },
  },
})

/** A removed note gets the 8 s notice with Undo; other writes tell the parent nothing. */
function notice(ctx: Ctx, output: Written) {
  if (output.refusal != null) return { type: 'toast' as const, text: output.refusal, changes: [] }
  const [write] = ctx.queue
  if (write?.op !== 'archive' || write.notice == null || output.change == null) return null
  return { type: 'toast' as const, text: write.notice, changes: [output.change] }
}
