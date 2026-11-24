import { describe, expect, it } from 'vitest'
import { stackTops } from './threadStack'

const slot = (id: string, top: number, height = 40) => ({ id, top, height })

describe('stackTops', () => {
  it('leaves cards where their anchors are when they fit', () => {
    expect([...stackTops([slot('a', 0), slot('b', 100)])]).toEqual([['a', 0], ['b', 100]])
  })

  it('pushes a card down below the one above it', () => {
    const tops = stackTops([slot('a', 0), slot('b', 10)])
    expect(tops.get('b')).toBe(48)
  })

  it('keeps the open card at its anchor and moves the others around it', () => {
    const tops = stackTops([slot('a', 90), slot('b', 100), slot('c', 110)], { pinned: 'b' })
    expect(tops.get('b')).toBe(100)
    expect(tops.get('a')).toBe(52)
    expect(tops.get('c')).toBe(148)
  })

  it('stacks from the top when pinning would push a card above the margin', () => {
    const tops = stackTops([slot('a', 0), slot('b', 10)], { pinned: 'b' })
    expect(tops.get('a')).toBe(0)
    expect(tops.get('b')).toBe(48)
  })

  it('orders by anchor, whatever order the cards come in', () => {
    const tops = stackTops([slot('late', 200), slot('early', 5)])
    expect(tops.get('early')).toBe(5)
    expect(tops.get('late')).toBe(200)
  })
})
