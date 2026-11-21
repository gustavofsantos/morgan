// The orb's WebGL scene. Loaded lazily (three.js is its own chunk). One renderer draws every orb:
// each orb asks for a frame and copies it into its own 2D canvas, so a board with many sessions
// holds a single WebGL context. A fullscreen quad and a fragment shader draw the three blob layers
// that the CSS orb (`.agent-orb-body`) draws with borders.
import { Color, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, WebGLRenderer } from 'three'
import type { GlOrb, OrbFrame } from './orbHub'

const VERTEX = /* glsl */ `
  varying vec2 vP;
  void main() {
    vP = position.xy;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

// Blob radius wobbles with a few angular harmonics; `uPhase` moves them and only advances while
// the run is active. Layer fill and edge strengths follow session.css.
const FRAGMENT = /* glsl */ `
  uniform float uPhase;
  uniform float uEnergy;
  uniform float uAa;
  uniform vec3 uInk;
  uniform vec3 uWash;
  varying vec2 vP;

  // x: fill coverage, y: edge coverage
  vec2 blob(vec2 p, vec2 centre, float radius, float seed, float wobble) {
    vec2 q = p - centre;
    float a = atan(q.y, q.x);
    float t = uPhase;
    float shape = 0.55 * sin(3.0 * a + t * 0.9 + seed)
                + 0.45 * sin(5.0 * a - t * 0.7 + seed * 1.7)
                + 0.25 * sin(2.0 * a + t * 1.3 + seed * 2.3);
    float d = length(q) - radius * (1.0 + wobble * shape);
    return vec2(1.0 - smoothstep(-uAa, uAa, d), 1.0 - smoothstep(0.0, 2.0 * uAa, abs(d)));
  }

  void main() {
    vec2 p = vP;
    float t = uPhase;
    float wobble = 0.07 + 0.05 * uEnergy;
    vec3 col = uWash;

    vec2 body = blob(p, vec2(0.0), 0.8, 0.0, wobble);
    col = mix(col, mix(uWash, uInk, 0.12), body.x);
    col = mix(col, uInk, 0.43 * body.y * body.x);

    vec2 driftA = vec2(sin(t * 0.55 + 1.0), cos(t * 0.45)) * 0.16 * uEnergy + vec2(-0.03, 0.05);
    vec2 mid = blob(p, driftA, 0.5, 2.0, wobble * 1.2);
    col = mix(col, uInk, 0.16 * mid.x);
    col = mix(col, uInk, 0.36 * mid.y);

    vec2 driftB = vec2(cos(t * 0.7 + 3.0), sin(t * 0.6 + 2.0)) * 0.14 * uEnergy + vec2(0.03, -0.02);
    vec2 core = blob(p, driftB, 0.28, 4.0, wobble * 1.4);
    col = mix(col, uInk, 0.31 * core.x);
    col = mix(col, uInk, 0.36 * core.y);

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`

/** Everything the shader needs besides the frame; the context is created by the caller. */
export function createGl(): GlOrb {
  const probe = document.createElement('canvas')
  if (!probe.getContext('webgl2')) throw new Error('WebGL 2 is not available')
  const renderer = new WebGLRenderer({ canvas: probe, alpha: false, antialias: false, powerPreference: 'low-power' })
  const scene = new Scene()
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const ink = new Color()
  const wash = new Color()
  const uniforms = {
    uPhase: { value: 0 },
    uEnergy: { value: 0 },
    uAa: { value: 0.02 },
    uInk: { value: ink },
    uWash: { value: wash },
  }
  const material = new ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms })
  const geometry = new PlaneGeometry(2, 2)
  scene.add(new Mesh(geometry, material))
  let size = 0

  return {
    render(frame: OrbFrame) {
      if (size !== frame.size) {
        size = frame.size
        renderer.setPixelRatio(1)
        renderer.setSize(size, size, false)
        uniforms.uAa.value = 2 / size
      }
      ink.setStyle(frame.ink)
      wash.setStyle(frame.selected ? frame.wash : frame.surface)
      uniforms.uPhase.value = frame.phase
      uniforms.uEnergy.value = frame.energy
      renderer.render(scene, camera)
      return renderer.domElement
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      renderer.dispose()
    },
  }
}
