import { describe, expect, it } from 'vitest'
import { navIndentPx, shortTagPath } from './tagLabel'

describe('shortTagPath', () => {
  it('keeps a path of two segments or fewer as it is', () => {
    expect(shortTagPath('ledger')).toBe('ledger')
    expect(shortTagPath('ledger/posting')).toBe('ledger/posting')
  })

  it('keeps the last two segments of a deeper path', () => {
    expect(shortTagPath('area/team/product/feature/subsystem/a-very-long-leaf-name')).toBe('…/subsystem/a-very-long-leaf-name')
  })
})

describe('navIndentPx', () => {
  it('indents 14 px per level', () => {
    expect(navIndentPx(0)).toBe(0)
    expect(navIndentPx(2)).toBe(28)
  })

  it('stops indenting past the cap, so deep rows keep their width', () => {
    expect(navIndentPx(3)).toBe(42)
    expect(navIndentPx(5)).toBe(42)
    expect(navIndentPx(9)).toBe(42)
  })
})
