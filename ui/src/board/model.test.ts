import { describe, expect, it } from 'vitest'
import { nodeModeSize, stackKey, type BoardNode } from './model'

const node = (id: string, z: string): BoardNode => ({ id, kind: 'postit', contentId: `c-${id}`, x: 0, y: 0, w: 180, h: 150, mode: 'minimized', z })

describe('nodeModeSize', () => {
  it('uses the size a node remembers for the mode, or the kind’s default', () => {
    expect(nodeModeSize({ expanded_size: { w: 701, h: 510 } }, 'doc', 'expanded')).toEqual({ w: 701, h: 510 })
    expect(nodeModeSize({}, 'doc', 'expanded')).toEqual({ w: 760, h: 600 })
  })

  it('ignores a remembered size that is not a positive width and height', () => {
    expect(nodeModeSize({ minimized_size: { w: 0, h: 10 } }, 'postit', 'minimized')).toEqual({ w: 180, h: 150 })
    expect(nodeModeSize({ minimized_size: 'big' }, 'postit', 'minimized')).toEqual({ w: 180, h: 150 })
    expect(nodeModeSize({ minimized_size: null }, 'postit', 'minimized')).toEqual({ w: 180, h: 150 })
  })
})

describe('stackKey', () => {
  it('orders a new node above the top or below the bottom of the stack', () => {
    const nodes = [node('a', 'a0'), node('b', 'a1')]
    expect(stackKey(nodes, true) > 'a1').toBe(true)
    expect(stackKey(nodes, false) < 'a0').toBe(true)
    expect(stackKey([], true)).toBeTruthy()
  })

  it('refuses nodes whose order keys are invalid', () => {
    expect(() => stackKey([node('bad', '!')], true)).toThrow(/invalid order keys/)
  })
})
