import { DirectionalLight, HemisphereLight, OrthographicCamera, PMREMGenerator, Scene, WebGLRenderer } from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import type { createOrbModel } from './orbModel'

export function createOrbScene() {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
  const room = new RoomEnvironment()
  const generator = new PMREMGenerator(renderer)
  const environment = generator.fromScene(room, 0.08)
  generator.dispose()
  room.dispose()

  const scene = new Scene()
  scene.environment = environment.texture
  scene.environmentIntensity = 0.86
  const camera = new OrthographicCamera(-1.3, 1.3, 1.3, -1.3, 0.1, 20)
  camera.position.set(0, 0, 5)
  const key = new DirectionalLight('#fff3e0', 2.5)
  key.position.set(-3, 4, 5)
  const rim = new DirectionalLight('#9fbaff', 2)
  rim.position.set(3, 1, -4)
  scene.add(key, rim, new HemisphereLight('#e5efff', '#434452', 1))

  return {
    render(model: ReturnType<typeof createOrbModel>, size: number, phase: number) {
      if (renderer.domElement.width !== size || renderer.domElement.height !== size) {
        renderer.setSize(size, size, false)
      }
      model.pose(phase)
      scene.add(model.body)
      renderer.render(scene, camera)
      scene.remove(model.body)
      return renderer.domElement
    },
    dispose() {
      environment.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
