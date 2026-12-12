import { fromCallback } from 'xstate'

/** Where the app is, in the page's address: `#/board/<id>` or `#/board/<id>/note/<id>`, so Voltar works. */
export interface Place { board: string | null; note: string | null }

export function hashOf(place: Place): string {
  if (place.board == null) return ''
  return place.note == null ? `#/board/${place.board}` : `#/board/${place.board}/note/${place.note}`
}

export function placeOf(hash: string): Place {
  const match = /^#\/board\/([\w-]+)(?:\/note\/([\w-]+))?$/.exec(hash)
  return { board: match?.[1] ?? null, note: match?.[2] ?? null }
}

/** Adds the place to the history, unless the address already says it (as after Voltar). */
export function remember(place: Place): void {
  const hash = hashOf(place)
  if (globalThis.location.hash === hash) return
  globalThis.history.pushState(null, '', hash === '' ? globalThis.location.pathname + globalThis.location.search : hash)
}

type Navigate = { type: 'navigate' } & Place

/** Opens the place in the address at start, and follows Voltar and Avançar. */
export const followHistory = fromCallback<{ type: 'noop' }, undefined, Navigate>(({ sendBack }) => {
  const start = placeOf(globalThis.location.hash)
  if (start.board != null) sendBack({ type: 'navigate', ...start })
  const onPop = () => sendBack({ type: 'navigate', ...placeOf(globalThis.location.hash) })
  globalThis.addEventListener('popstate', onPop)
  return () => globalThis.removeEventListener('popstate', onPop)
})

/** ⌘K anywhere opens the palette, ⌘, Configurações; ⌘[ and ⌘] go back and forward. */
export const hotkeys = fromCallback<{ type: 'noop' }, undefined, { type: 'find' } | { type: 'openSettings' }>(({ sendBack }) => {
  const onKey = (event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey)) return
    const key = event.key.toLowerCase()
    if (key === 'k') sendBack({ type: 'find' })
    else if (key === ',') sendBack({ type: 'openSettings' })
    else if (key === '[') globalThis.history.back()
    else if (key === ']') globalThis.history.forward()
    else return
    event.preventDefault()
  }
  globalThis.addEventListener('keydown', onKey)
  return () => globalThis.removeEventListener('keydown', onKey)
})
