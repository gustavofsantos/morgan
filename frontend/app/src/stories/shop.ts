import type { Sample } from '@morgan/client'
import { createSample, Morgan } from '@morgan/client'
import type { Board, BoardContent } from '@morgan/protocol'

import type { Thumbs } from '../ui/Thumb'

/** The sample shop as stories use it: the live client, and the boards as Início and each board show them. */
export interface Shop {
  sample: Sample
  morgan: Morgan
  boards: Board[]
  /** Each board's notes and tasks, by board id, as Início's thumbnails take them. */
  thumbs: Record<string, Thumbs>
  summer: BoardContent
  returns: BoardContent
  tasks: BoardContent
}

/** A fresh sample shop; `previews` reads the boards without opening them, so Início keeps its order. */
export async function loadShop(): Promise<Shop> {
  const sample = await createSample()
  const morgan = new Morgan(sample.client)
  const contents = await morgan.previews()
  const content = (board: Board) => contents.find((one) => one.board.id === board.id) as BoardContent
  return {
    sample, morgan, boards: contents.map((one) => one.board),
    thumbs: Object.fromEntries(contents.map((one) => [one.board.id, { notes: one.notes, tasks: one.tasks }])),
    summer: content(sample.summer), returns: content(sample.returns), tasks: content(sample.tasks),
  }
}

/** The shop the preview's loader made for this story. */
export const shopOf = (context: { loaded: Record<string, unknown> }) => context.loaded.shop as Shop
