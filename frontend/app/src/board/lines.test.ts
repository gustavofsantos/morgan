import { describe, expect, it } from 'vitest'

import { fitLabel } from './Lines'

const across = (width: number): [{ x: number; y: number }, { x: number; y: number }] => [{ x: 0, y: 0 }, { x: width, y: 0 }]

describe('the words of a typed connection', () => {
  it('stay whole when there is room', () => {
    expect(fitLabel('segue para', across(120))).toBe('segue para')
  })

  it('are cut to the room between the notes', () => {
    expect(fitLabel('usa: rótulo de conexão bem longo para caber', across(130))).toBe('usa: rótulo de cone…')
  })

  it('keep more on a steep line, which has room beside it', () => {
    const steep = fitLabel('usa: rótulo de conexão bem longo para caber', [{ x: 0, y: 0 }, { x: 0, y: 100 }])
    expect(steep).toHaveLength(33)
  })
})
