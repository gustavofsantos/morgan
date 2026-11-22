import { Mesh } from 'three'
import { describe, expect, it } from 'vitest'
import { foldDesign } from './orbDesign'
import { createOrbModel } from './orbModel'

describe('Fold', () => {
  it('deforms a single mesh at a fixed orientation and can reproduce its resting shape', () => {
    const model = createOrbModel(foldDesign)
    model.pose(0)
    const [surface] = model.body.children
    if (!(surface instanceof Mesh)) throw new Error('Expected a continuous mesh')
    const position = surface.geometry.getAttribute('position')
    const resting = Array.from(position.array)
    const rotation = model.body.rotation.toArray()

    model.pose(3)
    expect(model.body.children).toEqual([surface])
    expect(model.body.rotation.toArray()).toEqual(rotation)
    expect(Array.from(position.array)).not.toEqual(resting)

    model.pose(0)
    expect(Array.from(position.array)).toEqual(resting)
    model.dispose()
  })
})
