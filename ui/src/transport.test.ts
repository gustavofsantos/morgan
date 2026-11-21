import { describe, expect, it } from 'vitest'
import { createEventParser } from './transport'

describe('event stream parser', () => {
  it('yields the JSON of each data line once its event is complete, across chunk boundaries', () => {
    const received: unknown[] = []
    const parse = createEventParser((message) => received.push(message))
    parse('data: {"type":"state","sta')
    expect(received).toEqual([])
    parse('te":"running"}\n\ndata: {"type":"usage"}\n')
    expect(received).toEqual([{ type: 'state', state: 'running' }])
    parse('\n')
    expect(received).toHaveLength(2)
  })

  it('ignores comments and keep-alives, and handles CRLF', () => {
    const received: unknown[] = []
    const parse = createEventParser((message) => received.push(message))
    parse(': keep-alive\n\n')
    parse('data: {"a":1}\r\n\r\n')
    expect(received).toEqual([{ a: 1 }])
  })

  it('joins multi-line data', () => {
    const received: unknown[] = []
    createEventParser((message) => received.push(message))('data: [1,\ndata: 2]\n\n')
    expect(received).toEqual([[1, 2]])
  })
})
