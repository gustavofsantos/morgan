import { createContext, useContext } from 'react'

import type { MarkdownActor } from './machine'

/**
 * The app's one Markdown actor, which loads KaTeX and Mermaid and keeps the drawings. Without it
 * (a component shown alone), equations and diagrams show their source.
 */
export const MarkdownContext = createContext<MarkdownActor | null>(null)

export const useMarkdownActor = () => useContext(MarkdownContext)
