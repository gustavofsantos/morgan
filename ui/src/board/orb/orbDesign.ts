export const forms = ['Globe', 'Pleated', 'Crystal', 'Knot', 'Gyroscope', 'Cluster'] as const
export const finishes = ['Ceramic', 'Metal', 'Opal'] as const
export const patterns = ['Solid', 'Veined', 'Banded'] as const

export type OrbDesign = {
  seed: string
  form: typeof forms[number]
  finish: typeof finishes[number]
  pattern: typeof patterns[number]
  color: string
  detail: number
  pace: number
  reflections: number
}

type Preset = { name: string; agent: string; design: OrbDesign }
export const foldDesign: OrbDesign = { seed: 'lumen-stock', form: 'Pleated', finish: 'Ceramic', pattern: 'Solid', color: '#e98a42', detail: 8, reflections: 100, pace: 0.45 }

export const presets: Preset[] = [
  { name: 'Tide', agent: 'Product copy', design: { seed: 'lumen-copy', form: 'Globe', finish: 'Opal', pattern: 'Veined', color: '#497cca', detail: 4, reflections: 100, pace: 0.55 } },
  { name: 'Fold', agent: 'Stock checks', design: foldDesign },
  { name: 'Facet', agent: 'Pricing review', design: { seed: 'lumen-prices', form: 'Crystal', finish: 'Metal', pattern: 'Solid', color: '#a282df', detail: 3, reflections: 100, pace: 0.38 } },
  { name: 'Loop', agent: 'Returns triage', design: { seed: 'lumen-returns', form: 'Knot', finish: 'Ceramic', pattern: 'Banded', color: '#3fbb9f', detail: 5, reflections: 100, pace: 0.5 } },
  { name: 'Axis', agent: 'Checkout QA', design: { seed: 'lumen-checkout', form: 'Gyroscope', finish: 'Metal', pattern: 'Solid', color: '#7bb9e8', detail: 3, reflections: 100, pace: 0.62 } },
  { name: 'Bloom', agent: 'Support summaries', design: { seed: 'lumen-support', form: 'Cluster', finish: 'Opal', pattern: 'Solid', color: '#e78093', detail: 5, reflections: 100, pace: 0.44 } },
]

export function seedValues(seed: string) {
  let hash = 2166136261
  for (const character of seed) hash = Math.imul(hash ^ (character.codePointAt(0) ?? 0), 16777619)

  return Array.from({ length: 6 }, () => {
    // Mix each successive word before mapping it to the unit interval.
    hash = (hash + 0x9e3779b9) | 0
    let mixed = Math.imul(hash ^ (hash >>> 16), 0x21f0aaad)
    mixed = Math.imul(mixed ^ (mixed >>> 15), 0x735a2d97)
    return ((mixed ^ (mixed >>> 15)) >>> 0) / 4294967296
  })
}
