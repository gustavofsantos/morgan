import { closeHistory } from 'prosemirror-history'
import { Fragment, Slice, type Node } from 'prosemirror-model'
import { NodeSelection, TextSelection, type Command } from 'prosemirror-state'
import { Step, StepMap, StepResult, type Mappable } from 'prosemirror-transform'

/** A move rotates two adjacent ranges. Positions inside each range follow their original content. */
class BlockMoveMap extends StepMap {
  readonly start: number
  readonly split: number
  readonly end: number

  constructor(start: number, split: number, end: number) {
    super([start, end - start, end - start])
    this.start = start
    this.split = split
    this.end = end
  }

  override map(pos: number, assoc = 1): number {
    if (pos < this.start || pos > this.end) return pos
    if ((pos === this.start && assoc < 0) || (pos === this.end && assoc > 0)) return pos
    return pos < this.split || (pos === this.split && assoc < 0)
      ? pos + this.end - this.split
      : pos - (this.split - this.start)
  }

  override mapResult(pos: number, assoc = 1) {
    return StepMap.empty.mapResult(this.map(pos, assoc))
  }

  override invert() {
    return new BlockMoveMap(this.start, this.start + this.end - this.split, this.end)
  }
}

/** History repositions the current node by ID, including any edits made since the original move. */
export class BlockMoveStep extends Step {
  readonly id: string
  readonly after: string | null
  private positionMap: StepMap

  constructor(id: string, after: string | null, positionMap = StepMap.empty) {
    super()
    this.id = id
    this.after = after
    this.positionMap = positionMap
  }

  apply(doc: Node): StepResult {
    const from = doc.children.findIndex((node) => node.attrs.id === this.id)
    const anchor = this.after === null ? -1 : doc.children.findIndex((node) => node.attrs.id === this.after)
    if (from < 0 || (this.after !== null && anchor < 0) || from === anchor) {
      return StepResult.fail('Cannot find the block or its destination')
    }
    if (from === anchor + 1) {
      this.positionMap = StepMap.empty
      return StepResult.ok(doc)
    }
    const movingUp = from > anchor
    const first = movingUp ? anchor + 1 : from
    const last = movingUp ? from : anchor
    const start = doc.children.slice(0, first).reduce((pos, node) => pos + node.nodeSize, 0)
    const range = doc.children.slice(first, last + 1)
    const moved = doc.child(from)
    const content = Fragment.fromArray(movingUp ? [moved, ...range.slice(0, -1)] : [...range.slice(1), moved])
    const end = start + content.size
    const split = movingUp ? end - moved.nodeSize : start + moved.nodeSize
    this.positionMap = new BlockMoveMap(start, split, end)
    return StepResult.fromReplace(doc, start, end, new Slice(content, 0, 0))
  }

  override getMap(): StepMap {
    return this.positionMap
  }

  invert(doc: Node): BlockMoveStep {
    const index = doc.children.findIndex((node) => node.attrs.id === this.id)
    return new BlockMoveStep(this.id, doc.maybeChild(index - 1)?.attrs.id ?? null, this.positionMap.invert())
  }

  map(mapping: Mappable): BlockMoveStep {
    // History can ask for a map without applying the rebased step. On apply, use the live offsets.
    if (!(this.positionMap instanceof BlockMoveMap)) return this
    const { start, split, end } = this.positionMap
    return new BlockMoveStep(this.id, this.after, new BlockMoveMap(
      mapping.map(start, 1), mapping.map(split, 1), mapping.map(end, -1),
    ))
  }

  toJSON() {
    return { stepType: 'morganBlockMove', id: this.id, after: this.after }
  }
}

export function moveBlock(direction: -1 | 1): Command {
  return (state, dispatch) => {
    const { doc, selection } = state
    const { $from } = selection
    if (!(selection instanceof NodeSelection) &&
      (!(selection instanceof TextSelection) || $from.depth !== 1 || !$from.sameParent(selection.$to))) return false
    const index = $from.index(0)
    const id = doc.maybeChild(index)?.attrs.id as string | null | undefined
    const destination = index + direction
    if (!id || destination < 0 || destination >= doc.childCount) return false
    const predecessor = direction === -1 ? doc.maybeChild(destination - 1) : doc.child(destination)
    const after = predecessor?.attrs.id as string | null | undefined

    if (dispatch) {
      const tr = closeHistory(state.tr).step(new BlockMoveStep(id, after ?? null))
      dispatch(tr.scrollIntoView())
    }
    return true
  }
}
