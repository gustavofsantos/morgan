// One lazy WebGL scene draws Fold for all the board's session canvases.
import { foldDesign } from './orbDesign'
import { createOrbModel } from './orbModel'
import { createOrbScene } from './orbScene'
import type { GlOrb } from './orbHub'

export function createGl(): GlOrb {
  const scene = createOrbScene()
  const model = createOrbModel({ ...foldDesign, color: '#2f5bea' })
  model.setReflections(foldDesign.reflections)
  return {
    render: ({ size, phase }) => scene.render(model, size, phase),
    dispose() {
      model.dispose()
      scene.dispose()
    },
  }
}
