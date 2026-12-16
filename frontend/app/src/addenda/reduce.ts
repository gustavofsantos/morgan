import type { AddendaContext, AddendaEvent, AddendaWrite } from './types'

type Ctx = AddendaContext
type Change = Partial<Ctx>

const queued = (ctx: Ctx, write: AddendaWrite): Change => ({ queue: [...ctx.queue, write] })

/** Enter on the strip: an empty one goes away, any other is added; the stack stays open. */
function submit(ctx: Ctx): Change {
  const { writing } = ctx
  if (writing == null) return {}
  const text = writing.text.trim()
  if (text === '') return { writing: null }
  return { writing: null, ...queued(ctx, { op: 'add', note: writing.note, text }) }
}

type Handlers = { [K in AddendaEvent['type']]: (ctx: Ctx, event: Extract<AddendaEvent, { type: K }>) => Change }

const HANDLERS: Handlers = {
  openStack: (ctx, event) => ({
    open: event.note,
    writing: ctx.writing?.note === event.note ? ctx.writing : null,
    fresh: ctx.fresh.filter((id) => !event.ids.includes(id)),
  }),
  closeStack: () => ({ open: null, writing: null }),
  collapse: (ctx, event) => (ctx.open === event.note ? { open: null, writing: null } : {}),
  startAdd: (_ctx, event) => ({ open: event.note, writing: { note: event.note, text: '' } }),
  type: (ctx, event) => (ctx.writing == null ? {} : { writing: { ...ctx.writing, text: event.text } }),
  submit,
  cancel: () => ({ writing: null }),
  remove: (ctx, event) => queued(ctx, { op: 'remove', addendum: event.addendum }),
  copy: (ctx, event) => queued(ctx, { op: 'copy', text: event.text }),
  openLink: (ctx, event) => queued(ctx, { op: 'open', url: event.url }),
  agentAdded: (ctx, event) => ({ fresh: [...ctx.fresh, ...event.ids.filter((id) => !ctx.fresh.includes(id))] }),
}

/** Every event but the writes' results is a pure step from one context to the next. */
export const reduce = (ctx: Ctx, event: AddendaEvent): Change =>
  (HANDLERS[event.type] as (ctx: Ctx, event: AddendaEvent) => Change)(ctx, event)
