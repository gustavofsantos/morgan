import type { ApprovalRequest, Message } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { shortHash, stateOf, textOf, timeline } from './request-view'

const HOUR = 60 * 60 * 1000

function request(fields: Partial<ApprovalRequest>): ApprovalRequest {
  return {
    id: 'r1', address: 'morgan://request/r1', threadId: 't1', agentId: 'a1', kind: 'jira.comment', target: 'jira:SUP-123',
    summary: 'Pedir o segundo boleto', payload: {}, hash: 'sha256:4f1c00000000e09a', state: 'parked', author: { kind: 'agent', name: 'Triage agent' },
    createdAt: 0, expiresAt: 24 * HOUR, decidedAt: null, claim: null, outcome: null, endedAt: null, ...fields,
  }
}

describe('how a request reads', () => {
  it('finds the words a payload would write', () => {
    expect(textOf('Olá')).toBe('Olá')
    expect(textOf({ body: 'Pode enviar?' })).toBe('Pode enviar?')
    expect(textOf({ tool: 'x', input: { comment: 'No input' } })).toBe('No input')
    expect(textOf({ ids: [7] })).toBeNull()
    expect(textOf(7)).toBeNull()
  })

  it('says where it stands', () => {
    expect(stateOf(request({}), HOUR)).toBe('Parked · expires in 23 h')
    expect(stateOf(request({ expiresAt: HOUR }), HOUR - 5 * 60 * 1000)).toBe('Parked · expires in 5 min')
    expect(stateOf(request({ expiresAt: 0 }), HOUR)).toBe('Parked · expiring')
    expect(stateOf(request({ state: 'approved' }), 0)).toMatch(/^Approved/)
    expect(stateOf(request({ state: 'claimed', claim: { runner: 'factory', until: 1 } }), 0)).toBe('Claimed by factory')
    expect(stateOf(request({ state: 'claimed' }), 0)).toBe('Claimed by a runner')
    expect(stateOf(request({ state: 'executed', outcome: 'comment 10023' }), 0)).toBe('Executed · comment 10023')
    expect(stateOf(request({ state: 'executed' }), 0)).toBe('Executed')
    expect(stateOf(request({ state: 'failed', outcome: 'Jira 403' }), 0)).toBe('Failed · Jira 403')
    expect(stateOf(request({ state: 'failed' }), 0)).toBe('Failed')
    expect(stateOf(request({ state: 'rejected' }), 0)).toBe('Rejected')
    expect(stateOf(request({ state: 'expired' }))).toBe('Expired')
    expect(shortHash('sha256:4f1c00000000e09a')).toBe('sha256 4f1c…e09a')
  })

  it('puts messages and requests in the order they happened', () => {
    const message = (id: string, at: number) => ({ id, createdAt: at }) as Message
    const order = timeline([message('m1', 1), message('m2', 5)], [request({ createdAt: 3 })])
    expect(order.map((entry) => (entry.kind === 'message' ? entry.message.id : entry.request.id))).toEqual(['m1', 'r1', 'm2'])
  })
})
