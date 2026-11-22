import { useActorRef, useSelector } from '@xstate/react'
import { fromCallback, fromPromise } from 'xstate'
import { coreAvailable } from '../transport'
import { pollSettings, readSettings, updateSettings } from './core'
import { settingsMachine, WATCH_INTERVAL_MS, type SettingsContext, type SettingsEvent } from './settingsMachine'

/** Ctrl+, or ⌘, anywhere, also while a document or label has the focus. */
export const isSettingsShortcut = (event: KeyboardEvent) =>
  event.key === ',' && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey

const machine = settingsMachine.provide({
  actors: {
    read: fromPromise(async () => {
      if (!coreAvailable()) throw new Error('no core')
      return readSettings()
    }),
    save: fromPromise(({ input }) => updateSettings(input.update)),
    watch: fromCallback(({ input, sendBack }) => {
      let revision = input.revision
      let polling = false
      let stopped = false
      const poll = async () => {
        if (polling) return
        polling = true
        try {
          const view = await pollSettings(revision)
          if (stopped || !view) return
          revision = view.revision
          sendBack({ type: 'SYNC', view })
        } catch {
          // Try again on the next tick.
        } finally {
          polling = false
        }
      }
      const interval = window.setInterval(() => void poll(), WATCH_INTERVAL_MS)
      return () => {
        stopped = true
        window.clearInterval(interval)
      }
    }),
    shortcut: fromCallback(({ sendBack }) => {
      // Capture phase: the editor never sees the key first.
      const onKey = (event: KeyboardEvent) => {
        if (!isSettingsShortcut(event)) return
        event.preventDefault()
        sendBack({ type: 'TOGGLE' })
      }
      window.addEventListener('keydown', onKey, true)
      return () => window.removeEventListener('keydown', onKey, true)
    }),
  },
})

export type Settings = {
  context: SettingsContext
  send: (event: SettingsEvent) => void
}

export function useSettings(): Settings {
  const actor = useActorRef(machine)
  const context = useSelector(actor, (snapshot) => snapshot.context)
  return { context, send: (event) => actor.send(event) }
}
