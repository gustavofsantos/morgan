import { useActorRef, useSelector } from '@xstate/react'
import { fromCallback, fromPromise } from 'xstate'
import { coreAvailable } from '../transport'
import { pollSettings, readSettings, updateSettings } from './core'
import { OPEN_SETTINGS_EVENT } from './openSettings'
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
      const onRequest = () => sendBack({ type: 'OPEN' })
      window.addEventListener('keydown', onKey, true)
      window.addEventListener(OPEN_SETTINGS_EVENT, onRequest)
      return () => {
        window.removeEventListener('keydown', onKey, true)
        window.removeEventListener(OPEN_SETTINGS_EVENT, onRequest)
      }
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
