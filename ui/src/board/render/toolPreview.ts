// What a creation tool shows under the pointer on the upper canvas: the document, post-it or session
// ghost a click would place, or the Shape tool's outline (#155). Pure, so the renderer only paints.
import { shapeOutline } from '../interaction/shapeDraw'
import { isCreationTool, type ShapeDraft, type Tool, type View } from '../viewport'
import type { ChromeFrame } from './paintChrome'

export type ToolFacts = { tool: Tool; spaceHeld: boolean; view: View; shape: string; shapeDraft: ShapeDraft | null }

/** `hover` is the pointer over open canvas, in board pixels, or null. Nothing shows while Space pans. */
export function toolPreview(facts: ToolFacts, hover: { x: number; y: number } | null): Pick<ChromeFrame, 'ghost' | 'outline'> {
  const { tool, spaceHeld, view, shape, shapeDraft } = facts
  if (spaceHeld) return { ghost: null, outline: null }
  const ghost = isCreationTool(tool) && hover ? { kind: tool, at: hover } : null
  const outline = tool === 'shape' ? shapeOutline({ draft: shapeDraft, shape, hover, view }) : null
  return { ghost, outline }
}
