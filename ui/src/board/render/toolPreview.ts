// What a creation tool shows under the pointer on the upper canvas: the document, post-it or session
// ghost a click would place, the Shape tool's outline (#155), or the Text tool's width (#157). Pure, so the renderer only paints.
import { shapeOutline } from '../interaction/shapeDraw'
import { isCreationTool, type ShapeDraft, type Tool, type View } from '../viewport'
import type { ChromeFrame } from './paintChrome'

export type ToolFacts = { tool: Tool; spaceHeld: boolean; view: View; shape: string; shapeDraft: ShapeDraft | null; textDraft?: { x: number; y: number; w: number; h: number } | null | undefined }

/** The Text tool's dragged width (#157), drawn as a dashed rectangle. */
function textOutline({ tool, textDraft }: ToolFacts): ChromeFrame['outline'] {
  return tool === 'text' && textDraft ? { shape: 'rectangle', box: textDraft } : null
}

/** `hover` is the pointer over open canvas, in board pixels, or null. Nothing shows while Space pans. */
export function toolPreview(facts: ToolFacts, hover: { x: number; y: number } | null): Pick<ChromeFrame, 'ghost' | 'outline'> {
  const { tool, spaceHeld, view, shape, shapeDraft } = facts
  if (spaceHeld) return { ghost: null, outline: null }
  const ghost = isCreationTool(tool) && hover ? { kind: tool, at: hover } : null
  const outline = tool === 'shape' ? shapeOutline({ draft: shapeDraft, shape, hover, view }) : textOutline(facts)
  return { ghost, outline }
}
