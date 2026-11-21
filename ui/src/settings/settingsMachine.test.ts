import { createActor, fromPromise } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import type { SettingsState, SettingsUpdate } from './core'
import { settingsState } from './fixtures'
import { settingsMachine } from './settingsMachine'

async function started(options: { read?: () => Promise<SettingsState>; save?: (update: SettingsUpdate) => Promise<SettingsState> } = {}) {
  const save = vi.fn(options.save ?? (async () => settingsState()))
  const actor = createActor(
    settingsMachine.provide({
      actors: {
        read: fromPromise(options.read ?? (async () => settingsState())),
        save: fromPromise(({ input }) => save(input.update)),
      },
    }),
  )
  actor.start()
  await vi.waitFor(() => expect(actor.getSnapshot().value).not.toBe('loading'))
  return { actor, save, context: () => actor.getSnapshot().context }
}

const settled = (actor: Awaited<ReturnType<typeof started>>['actor']) =>
  vi.waitFor(() => expect(actor.getSnapshot().value).toEqual({ ready: 'idle' }))

describe('settingsMachine', () => {
  it('reads the file and fills the data-folder field from it', async () => {
    const { context } = await started({ read: async () => settingsState({ settings: { data_dir: '~/notes', canvas: { grid: false } } }) })
    expect(context().view?.settings.canvas.grid).toBe(false)
    expect(context().draft).toBe('~/notes')
  })

  it('keeps the defaults when there is no core to read from', async () => {
    const { actor, context } = await started({ read: async () => Promise.reject(new Error('no core')) })
    expect(actor.getSnapshot().value).toBe('unavailable')
    expect(context().view).toBeNull()
    actor.send({ type: 'TOGGLE' })
    expect(context().open).toBe(false)
  })

  it('opens and closes the panel', async () => {
    const { actor, context } = await started()
    actor.send({ type: 'TOGGLE' })
    expect(context().open).toBe(true)
    actor.send({ type: 'TOGGLE' })
    expect(context().open).toBe(false)
    actor.send({ type: 'OPEN' })
    actor.send({ type: 'CLOSE' })
    expect(context().open).toBe(false)
  })

  it('saves a canvas change at once and adopts the file as written', async () => {
    const saved = settingsState({ settings: { data_dir: null, canvas: { grid: false } }, revision: 'r2' })
    const { actor, save, context } = await started({ save: async () => saved })
    actor.send({ type: 'SET_GRID', value: false })
    await settled(actor)
    expect(save).toHaveBeenCalledWith({ canvas_grid: false })
    expect(context().view).toBe(saved)
    expect(context().saved).toBe(true)
  })

  it('applies the data folder, or removes the key when the field is empty', async () => {
    const { actor, save, context } = await started()
    actor.send({ type: 'DRAFT', text: '  ~/elsewhere ' })
    expect(context().dirty).toBe(true)
    actor.send({ type: 'APPLY_DATA_DIR' })
    await settled(actor)
    expect(save).toHaveBeenLastCalledWith({ data_dir: '~/elsewhere' })
    expect(context().dirty).toBe(false)
    actor.send({ type: 'DRAFT', text: ' ' })
    actor.send({ type: 'APPLY_DATA_DIR' })
    await settled(actor)
    expect(save).toHaveBeenLastCalledWith({ data_dir: null })
    actor.send({ type: 'USE_DEFAULT_DATA_DIR' })
    await settled(actor)
    expect(save).toHaveBeenCalledTimes(3)
  })

  it('shows why a save failed and keeps what the person typed', async () => {
    const { actor, context } = await started({ save: async () => Promise.reject(new Error('data_dir must be absolute')) })
    actor.send({ type: 'DRAFT', text: 'notes' })
    actor.send({ type: 'APPLY_DATA_DIR' })
    await settled(actor)
    expect(context().message).toBe('data_dir must be absolute')
    expect(context().draft).toBe('notes')
    actor.send({ type: 'DRAFT', text: 'notes2' })
    expect(context().message).toBeNull()
  })

  it('follows edits made outside the app, but not over a field being typed in', async () => {
    const { actor, context } = await started()
    const edited = settingsState({ settings: { data_dir: '~/a', canvas: { grid: false } }, revision: 'r2' })
    actor.send({ type: 'SYNC', view: edited })
    expect(context().view).toBe(edited)
    expect(context().draft).toBe('~/a')
    actor.send({ type: 'DRAFT', text: '~/mine' })
    actor.send({ type: 'SYNC', view: settingsState({ settings: { data_dir: '~/b', canvas: { grid: false } }, revision: 'r3' }) })
    expect(context().draft).toBe('~/mine')
    expect(context().view?.settings.data_dir).toBe('~/b')
  })

  it('refuses to save while the file is invalid or the folder comes from the environment', async () => {
    const { actor, save } = await started({ read: async () => settingsState({ error: 'line 3' }) })
    actor.send({ type: 'SET_GRID', value: false })
    actor.send({ type: 'APPLY_DATA_DIR' })
    expect(save).not.toHaveBeenCalled()

    const env = await started({
      read: async () => settingsState({ data_dir: { ...settingsState().data_dir, source: 'env' } }),
    })
    env.actor.send({ type: 'APPLY_DATA_DIR' })
    env.actor.send({ type: 'USE_DEFAULT_DATA_DIR' })
    expect(env.save).not.toHaveBeenCalled()
    env.actor.send({ type: 'SET_GRID', value: false })
    expect(env.save).toHaveBeenCalledWith({ canvas_grid: false })
  })
})
