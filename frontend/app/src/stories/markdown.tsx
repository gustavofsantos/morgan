import type { Morgan } from '@morgan/client'
import type { ComponentType } from 'react'
import { action } from 'storybook/actions'

import { MarkdownContext } from '../markdown/context'
import { markdownMachine } from '../markdown/machine'
import type { MarkdownActor } from '../markdown/machine'
import { childOf } from './harness'
import { shopOf } from './shop'

const actors = new WeakMap<Morgan, MarkdownActor>()

/** One markdown actor per sample shop, as the app runs one: KaTeX and Mermaid load once. */
function actorOf(morgan: Morgan): MarkdownActor {
  const known = actors.get(morgan)
  if (known != null) return known
  const actor = childOf(markdownMachine, { morgan }, action('app'))
  actors.set(morgan, actor)
  return actor
}

/** Gives a story what the app gives every note: the actor that draws diagrams and equations. */
export const withMarkdown = (Story: ComponentType, context: { loaded: Record<string, unknown> }) => (
  <MarkdownContext value={actorOf(shopOf(context).morgan)}><Story /></MarkdownContext>
)
