import {
  Color, DodecahedronGeometry, DynamicDrawUsage, Float32BufferAttribute, Group, Mesh, MeshPhysicalMaterial,
  SphereGeometry, TorusGeometry, TorusKnotGeometry, Vector3,
} from 'three'
import type { BufferGeometry, BufferAttribute } from 'three'
import { seedValues, type OrbDesign } from './orbDesign'

const finishes = {
  Ceramic: { roughness: 0.34, metalness: 0.05, clearcoat: 0.7 },
  Metal: { roughness: 0.25, metalness: 0.87, clearcoat: 0.35 },
  Opal: { roughness: 0.27, metalness: 0.21, clearcoat: 1, iridescence: 0.85, iridescenceIOR: 1.45 },
}

type OrbShape = Omit<OrbDesign, 'reflections'>

function applySurface(geometry: BufferGeometry, design: OrbShape, phase: number) {
  const position = geometry.getAttribute('position')
  const base = new Color(design.color)
  const dark = base.clone().multiplyScalar(0.16)
  const light = base.clone().offsetHSL(0.09, -0.1, 0.25)
  const color = new Color()
  const colors: number[] = []
  const veined = design.pattern === 'Veined'

  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i)
    const y = position.getY(i)
    const z = position.getZ(i)
    const warp = Math.sin(x * 3.6 + phase) + Math.sin(z * 4.3 - phase) * 0.7
    const wave = veined
      ? Math.sin((y + 0.55 * warp) * design.detail * 2.1 + x * 2)
      : Math.sin(y * design.detail * 3 + x * 2 + warp)
    const amount = veined ? Math.pow(1 - Math.abs(wave), 2.4) : (wave + 1) / 2
    color.copy(base).lerp(dark, amount * 0.8).lerp(light, (1 - amount) * 0.5)
    colors.push(color.r, color.g, color.b)
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
}

function createPleats(detail: number, seedAngle: number, depth: number) {
  const radius = 0.98
  const halfHeight = radius * 0.93
  const geometry = new SphereGeometry(radius, 112, 64)
  const positions = (geometry.getAttribute('position') as BufferAttribute).setUsage(DynamicDrawUsage)
  const normals = (geometry.getAttribute('normal') as BufferAttribute).setUsage(DynamicDrawUsage)
  const surface = Array.from({ length: positions.count }, (_, i) => {
    const latitude = positions.getY(i) / radius
    const envelope = Math.max(0, 1 - latitude * latitude)
    const longitude = Math.atan2(positions.getZ(i), positions.getX(i))
    return {
      latitude, envelope, crossSection: radius * Math.sqrt(envelope),
      cos: Math.cos(longitude), sin: Math.sin(longitude),
      groove: longitude * detail + latitude * radius * 2.8 + seedAngle,
      longitude,
    }
  })
  const normal = new Vector3()
  let lastPhase: number | undefined

  return {
    geometry,
    deform(phase: number) {
      if (phase === lastPhase) return
      lastPhase = phase
      const travel = phase * 2.8
      const flex = Math.sin(phase * 1.5) * 1.55
      const squeeze = Math.sin(phase * 1.9) * 0.38
      for (let i = 0; i < surface.length; i++) {
        const { latitude, envelope, crossSection, cos, sin, groove, longitude } = surface[i]
        const pressure = longitude * 2 + seedAngle - phase
        const amplitude = depth * (1 + squeeze * Math.cos(pressure))
        const fold = groove + travel + latitude * flex + squeeze * 2 * Math.sin(pressure)
        const ridge = Math.cos(fold)
        const slope = -amplitude * Math.sin(fold)
        const stretch = 1 + envelope * amplitude * ridge
        const width = crossSection * stretch
        positions.setXYZ(i, cos * width, halfHeight * latitude, sin * width)

        // Differentiate the deformed surface so highlights follow the folds, including at the UV seam.
        const around = crossSection * envelope * (
          slope * (detail + squeeze * 4 * Math.cos(pressure))
          - depth * squeeze * 2 * Math.sin(pressure) * ridge
        )
        const along = latitude * radius * radius * stretch * stretch
          - width * crossSection * (envelope * slope * (radius * 2.8 + flex) - 2 * latitude * amplitude * ridge)
        normal.set(halfHeight * (width * cos + around * sin), along, halfHeight * (width * sin - around * cos)).normalize()
        normals.setXYZ(i, normal.x, normal.y, normal.z)
      }
      positions.needsUpdate = true
      normals.needsUpdate = true
    },
  }
}

export function createOrbModel(design: OrbShape) {
  const [phase, tilt, twist, variation, hue, orbit] = seedValues(design.seed)
  const angle = phase * Math.PI * 2
  const body = new Group()
  const rings: Group[] = []
  const geometries: BufferGeometry[] = []
  const base = new Color(design.color)
  const textured = design.pattern !== 'Solid'
  const finish = finishes[design.finish]
  const material = new MeshPhysicalMaterial({
    ...finish,
    color: textured ? 0xffffff : base,
    vertexColors: textured,
    flatShading: design.form === 'Crystal',
  })
  const accentFinish = { roughness: 0.22, metalness: 0.62, clearcoat: 0.85 }
  const accent = new MeshPhysicalMaterial({
    ...accentFinish,
    color: base.clone().offsetHSL(hue * 0.14 - 0.04, -0.13, 0.23),
  })

  function add(geometry: BufferGeometry, parent = body, surface = material) {
    geometries.push(geometry)
    if (textured && surface === material) applySurface(geometry, design, angle)
    const mesh = new Mesh(geometry, surface)
    parent.add(mesh)
    return mesh
  }

  let pleats: ReturnType<typeof createPleats> | undefined

  switch (design.form) {
    case 'Globe': {
      add(new SphereGeometry(0.97, 96, 64)).scale.set(1, 0.95, 0.99)
      break
    }
    case 'Pleated': {
      pleats = createPleats(design.detail, angle, 0.08 + variation * 0.035)
      pleats.deform(0)
      add(pleats.geometry)
      break
    }
    case 'Crystal': {
      const geometry = new DodecahedronGeometry(1.04, design.detail >= 6 ? 1 : 0)
      add(geometry).scale.set(0.88 + variation * 0.2, 1.04, 0.82 + design.detail * 0.02)
      break
    }
    case 'Knot': {
      const loops = design.detail >= 7 ? 3 : 2
      add(new TorusKnotGeometry(0.6, 0.16 + variation * 0.025 + design.detail * 0.009, 160, 20, loops, loops + 1))
      break
    }
    case 'Gyroscope': {
      add(new SphereGeometry(0.43, 48, 32))
      for (let i = 0; i < Math.min(Math.ceil(design.detail / 2), 4); i++) {
        const ring = new Group()
        const radius = 1.07 - i * 0.15
        add(new TorusGeometry(radius, 0.029 + design.detail * 0.003, 12, 96), ring, accent)
        add(new SphereGeometry(0.075, 20, 16), ring, accent).position.x = radius
        body.add(ring)
        rings.push(ring)
      }
      break
    }
    case 'Cluster': {
      const direction = new Vector3()
      add(new SphereGeometry(0.63, 48, 32))
      for (let i = 0; i < design.detail; i++) {
        const y = 1 - 2 * (i + 0.5) / design.detail
        const radius = Math.sqrt(1 - y * y)
        const longitude = i * Math.PI * (3 - Math.sqrt(5)) + angle
        direction.set(Math.cos(longitude) * radius, y, Math.sin(longitude) * radius)
        const lobe = add(new SphereGeometry(0.36 + 0.1 * Math.sin(longitude + twist), 40, 28))
        lobe.position.copy(direction).multiplyScalar(0.55 + orbit * 0.07)
      }
      break
    }
  }

  const initialYaw = design.form === 'Knot' ? (phase - 0.5) * 0.9 : angle

  return {
    body,
    setReflections(amount: number) {
      const strength = amount / 100
      const surfaces = [[material, finish], [accent, accentFinish]] as const
      for (const [surface, defaults] of surfaces) {
        const clearcoat = defaults.clearcoat * strength
        const iridescence = 'iridescence' in defaults ? defaults.iridescence * strength : 0
        if ((surface.clearcoat > 0) !== (clearcoat > 0) || (surface.iridescence > 0) !== (iridescence > 0)) {
          surface.needsUpdate = true
        }
        surface.clearcoat = clearcoat
        surface.iridescence = iridescence
        surface.specularIntensity = strength
        surface.metalness = defaults.metalness * strength
      }
    },
    pose(time: number) {
      const phase = time * design.pace
      const breath = 1 + Math.sin(phase * 2) * 0.045
      const pitch = (tilt - 0.5) * 0.7
      const roll = (twist - 0.5) * 0.48
      const nod = Math.sin(phase) * 0.24
      if (design.form === 'Knot') {
        body.rotation.set(pitch + nod, initialYaw + Math.sin(phase) * 0.46, roll + phase)
      } else if (pleats) {
        body.rotation.set(pitch, initialYaw, roll)
        pleats.deform(phase)
      } else if (design.form === 'Cluster') {
        body.rotation.set(pitch + nod, initialYaw + Math.sin(phase) * 0.6, roll)
      } else {
        body.rotation.set(pitch + nod, initialYaw + phase, roll)
      }
      body.scale.setScalar(design.form === 'Cluster' ? breath : 1)
      rings.forEach((ring, i) => {
        ring.rotation.set(0.5 + i * 0.84 + phase * (i % 2 ? -1 : 1), orbit + i * 0.7 + phase * 0.6, i * 0.9)
      })
    },
    dispose() {
      geometries.forEach((geometry) => geometry.dispose())
      material.dispose()
      accent.dispose()
    },
  }
}
