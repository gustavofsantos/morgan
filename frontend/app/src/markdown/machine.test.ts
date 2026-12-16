import { createMemoryClient, Morgan } from '@morgan/client'
import type { Board, NoteColor } from '@morgan/protocol'
import type { AnyEventObject } from 'xstate'
import { createActor, fromPromise, waitFor } from 'xstate'
import { describe, expect, it, vi } from 'vitest'

import { childOf } from '../stories/harness'
import { DRAWN_MAX, drawKey } from './blocks'
import type { Picture } from './blocks'
import { markdownMachine } from './machine'

const picture: Picture = { src: 'data:image/svg+xml,x', width: 100, height: 50 }

async function shop() {
  const client = createMemoryClient([{ title: 'Lançamento da liquidação de verão' }])
  const [board] = (await client.request({ cmd: 'listBoards' })) as Board[]
  const note = await client.request({
    cmd: 'createNote', args: { board: board.id, note: { text: '# Política de **devoluções**\n30 dias', color: 'yellow', x: 0, y: 0, w: 260, h: 64 } },
  }) as { value: { id: string } }
  return { client, morgan: new Morgan(client), board, note: note.value }
}

const machine = (draw: (source: string) => Promise<Picture>, loadMath = async () => (source: string) => `<b>${source}</b>`) =>
  markdownMachine.provide({
    actors: {
      draw: fromPromise(({ input }: { input: { source: string; key: string; color: NoteColor } }) => draw(input.source)),
      loadMath: fromPromise(loadMath),
    },
  })

describe('markdown actor', () => {
  it('loads KaTeX once, when an equation first asks', async () => {
    const load = vi.fn(async () => (source: string) => source)
    const { morgan } = await shop()
    const actor = createActor(machine(async () => picture, load), { input: { morgan } }).start()
    expect(actor.getSnapshot().context.math).toBeNull()
    actor.send({ type: 'needMath' })
    actor.send({ type: 'needMath' })
    await waitFor(actor, (state) => state.context.math != null)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('remembers when KaTeX could not load', async () => {
    const { morgan } = await shop()
    const actor = createActor(machine(async () => picture, async () => { throw new Error('gone') }), { input: { morgan } }).start()
    actor.send({ type: 'needMath' })
    const state = await waitFor(actor, (now) => now.context.mathFailed)
    expect(state.context.math).toBeNull()
  })

  it('draws diagrams one at a time and keeps each drawing', async () => {
    const order: string[] = []
    const { morgan } = await shop()
    const actor = createActor(machine(async (source) => {
      order.push(source)
      if (source === 'ruim') throw new Error('Parse error on line 2')
      return picture
    }), { input: { morgan } }).start()
    actor.send({ type: 'draw', source: 'flowchart LR', color: 'yellow' })
    actor.send({ type: 'draw', source: 'flowchart LR', color: 'yellow' })
    actor.send({ type: 'draw', source: 'ruim', color: 'yellow' })
    actor.send({ type: 'draw', source: 'x'.repeat(20_001), color: 'yellow' })
    await waitFor(actor, (state) => Object.keys(state.context.drawn).length === 3)
    const { drawn } = actor.getSnapshot().context
    expect(order).toEqual(['flowchart LR', 'ruim'])
    expect(drawn[drawKey('flowchart LR', 'yellow')]).toEqual({ picture })
    expect(drawn[drawKey('ruim', 'yellow')]).toMatchObject({ failure: { line: 1 } })
    expect(drawn[drawKey('x'.repeat(20_001), 'yellow')]).toMatchObject({ failure: { message: expect.stringContaining('grande demais') } })
    actor.send({ type: 'draw', source: 'flowchart LR', color: 'yellow' })
    expect(order).toHaveLength(2)
  })

  it('keeps only the newest drawings', async () => {
    const { morgan } = await shop()
    const actor = createActor(machine(async () => picture), { input: { morgan } }).start()
    for (let index = 0; index <= DRAWN_MAX; index += 1) actor.send({ type: 'draw', source: `graph ${index}`, color: 'blue' })
    await waitFor(actor, (state) => state.context.queue.length === 0 && state.context.drawn[drawKey(`graph ${DRAWN_MAX}`, 'blue')] != null)
    const { drawn } = actor.getSnapshot().context
    expect(Object.keys(drawn)).toHaveLength(DRAWN_MAX)
    expect(drawn[drawKey('graph 0', 'blue')]).toBeUndefined()
  })

  it('reads the titles of morgan:// addresses, once each', async () => {
    const { morgan, board, note } = await shop()
    const actor = createActor(machine(async () => picture), { input: { morgan } }).start()
    actor.send({ type: 'title', uri: `morgan://note/${note.id}` })
    actor.send({ type: 'title', uri: `morgan://note/${note.id}` })
    actor.send({ type: 'title', uri: `morgan://board/${board.id}` })
    actor.send({ type: 'title', uri: 'morgan://note/missing' })
    await waitFor(actor, (state) => state.context.titles[`morgan://board/${board.id}`] != null && state.context.titles[`morgan://note/${note.id}`] != null)
    const { titles } = actor.getSnapshot().context
    expect(titles[`morgan://note/${note.id}`]).toBe('Política de devoluções')
    expect(titles[`morgan://board/${board.id}`]).toBe('Lançamento da liquidação de verão')
    expect(titles['morgan://note/missing']).toBeNull()
  })

  it('follows a link: the browser for http(s), the item in the app for morgan://', async () => {
    const { client, morgan, board, note } = await shop()
    const open = vi.spyOn(client, 'openUrl')
    const heard: AnyEventObject[] = []
    const actor = childOf(machine(async () => picture), { morgan }, (event) => heard.push(event))
    actor.send({ type: 'follow', url: 'https://loja.com/devolucoes' })
    expect(open).toHaveBeenCalledWith('https://loja.com/devolucoes')
    actor.send({ type: 'follow', url: `morgan://note/${note.id}` })
    actor.send({ type: 'follow', url: `morgan://board/${board.id}` })
    actor.send({ type: 'follow', url: 'morgan://note/missing' })
    await vi.waitFor(() => expect(heard).toHaveLength(2))
    expect(heard).toContainEqual({ type: 'open', id: board.id, note: note.id })
    expect(heard).toContainEqual({ type: 'open', id: board.id, note: undefined })
  })
})
