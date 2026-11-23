// How an item may be resized, whatever its family (#155): a component by its kind's spec, a shape by
// the shape minimum. Selection and the transform handles ask this and know no kinds.
import { componentOf } from './components/registry'
import type { NodeSize } from './model'
import { SHAPE_MINIMUM } from './shapes'

export type Sizing = { resizable: boolean; minimum: NodeSize }

export function sizingOf(kind: string): Sizing {
  if (kind === 'shape') return { resizable: true, minimum: SHAPE_MINIMUM }
  const { resizable, sizes } = componentOf(kind)
  return { resizable, minimum: sizes.minimum }
}
