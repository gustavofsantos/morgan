import { describe, expect, it } from 'vitest'

import { Morgan, createMemoryClient } from './index'
import { canonical, payloadHash, sha256 } from './sha256'

describe('approval requests in memory', () => {
  it('parks a payload, approves it by its hash, and a rejection tells the thread', async () => {
    const client = createMemoryClient()
    const morgan = new Morgan(client)
    const { value: agent } = await morgan.mail.createAgent({ name: 'Triage agent', mailbox: 'sup-triage' })
    const { value: first } = await morgan.mail.startThread(agent.id, 'SUP-123 · Boleto gerado em dobro', 'Cliente pagou duas vezes.')
    const park = (kind: string) => client.asAgent('Triage agent', {
      cmd: 'parkRequest',
      args: { thread: first.threadId, kind, target: 'jira:SUP-123', summary: null, payload: { body: 'Pode enviar o segundo boleto?' }, ttl: null },
    }) as Promise<{ value: { address: string; hash: string; summary: string; expiresAt: number; createdAt: number } }>
    const { value: request } = await park('jira.comment')
    expect(request.summary).toBe('jira.comment on jira:SUP-123')
    expect(request.hash).toBe(payloadHash({ body: 'Pode enviar o segundo boleto?' }))
    expect(request.expiresAt - request.createdAt).toBe(24 * 60 * 60 * 1000)
    const [summary] = await morgan.mail.listThreads()
    expect(summary).toMatchObject({ parked: 1, needsYou: true })
    await expect(client.asAgent('Triage agent', { cmd: 'decideRequest', args: { request: request.address, approve: true, hash: request.hash, note: null } }))
      .rejects.toThrow('Only the person')
    await expect(morgan.mail.decide({ request: request.address, approve: true, hash: 'sha256:x', note: null })).rejects.toThrow('changed')
    const { value: approved } = await morgan.mail.decide({ request: request.address, approve: true, hash: request.hash, note: null })
    expect(approved.state).toBe('approved')
    await expect(morgan.mail.decide({ request: request.address, approve: true, hash: request.hash, note: null })).rejects.toThrow('approved')

    const { value: second } = await park('jira.transition')
    await morgan.mail.decide({ request: second.address, approve: false, hash: second.hash, note: 'Ainda não' })
    const content = await morgan.mail.openThread(first.threadId)
    expect(content.requests.map((one) => one.state)).toEqual(['approved', 'rejected'])
    expect(content.messages.at(-1)?.body).toMatch(/rejected the request .*: Ainda não$/)
    const listed = await client.request({ cmd: 'listRequests', args: { state: null, kind: 'jira.*', thread: first.threadId } })
    expect(listed).toHaveLength(2)
    await expect(park('jira comment')).rejects.toThrow('no spaces')
  })

  it('hashes the canonical payload as the Rust core does', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256('a'.repeat(100))).toBe('2816597888e4a0d3a36b82b83316ab32680eb8f00f8cd3b904d681246d285a0e')
    expect(canonical({ meta: { b: 1, a: [true, null] }, body: 'Olá' })).toBe('{"body":"Olá","meta":{"a":[true,null],"b":1}}')
    expect(payloadHash({ b: 1, a: 2 })).toBe(payloadHash({ a: 2, b: 1 }))
  })
})
