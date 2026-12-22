import { describe, expect, it } from 'vitest'

import type { Signal } from './index'
import { Morgan, createMemoryClient } from './index'

describe('projects', () => {
  it('are made, linked once each and listed by name', async () => {
    const client = createMemoryClient()
    const morgan = new Morgan(client)
    const signals: Signal[] = []
    client.subscribe((signal) => signals.push(signal))
    const { value: billing } = await morgan.projects.create({ name: ' Billing ', description: ' Invoicing. ' })
    await morgan.projects.create({ name: 'checkout' })
    expect(billing).toMatchObject({ name: 'Billing', description: 'Invoicing.', address: `morgan://project/${billing.id}` })
    expect(signals[0]).toMatchObject({ kind: 'event', event: { boards: [], projects: [billing.id] } })
    const { value: linked } = await morgan.projects.update(billing.id, { repositories: ['/src/a ', '', '/src/a', '/src/b'] })
    expect(linked.repositories).toEqual(['/src/a', '/src/b'])
    expect((await morgan.projects.list()).map((project) => project.name)).toEqual(['Billing', 'checkout'])
  })

  it('archive, and come back with Undo; only the person manages them', async () => {
    const client = createMemoryClient()
    const morgan = new Morgan(client)
    const { value: billing } = await morgan.projects.create({ name: 'Billing' })
    const { change } = await morgan.projects.archive(billing.id)
    expect(await morgan.projects.list()).toEqual([])
    await morgan.undo(change.id)
    expect(await morgan.projects.list()).toHaveLength(1)
    await expect(client.asAgent('Claude', { cmd: 'createProject', args: { project: { name: 'Mine' } } })).rejects.toThrow('only the person')
    await expect(morgan.projects.create({ name: '  ' })).rejects.toThrow('name')
  })
})
