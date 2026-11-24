// The component contract, UI side (#153). A component is a content-backed item a `node` record
// places on the board; each kind declares here what the board needs to know about it, in one entry.
// Its DOM view is listed beside it in `views.tsx`. The core and the MCP tools declare the same kinds
// in `crates/morgan-core/src/components.rs` and `crates/morgan-tools/src/components.rs`; keep sizes,
// indexing and copy in sync with them. `docs/architecture.md`, "Adding a component kind", walks
// through adding one.
//
// A node whose kind this build does not know gets the placeholder: a neutral box with the kind's
// name, no handles, no menu, nothing to edit.
import type { MenuItem } from '../contextMenuMachine'
import type { ContentDoc } from '../content'
import { contentTitle, postitText } from '../content'
import type { NodeKind, NodeMode, NodeSize } from '../model'
import type { Theme } from '../render/theme'
import { todoItems, todoProgress, todoTitle } from '../todo/items'

/** The canvas colours that are one value (not the shape palette). */
type Colour = Exclude<keyof Theme, 'palette'>

/** Where the content lives: an Automerge doc, a blob (#145), a data-source pipeline (docs/ideas/embeds.md), or nowhere. */
export type ContentSource = 'automerge' | 'blob' | 'data' | 'none'

/** How the canvas draws the component when it is not mounted. One path per style, so 2,000 cost a few ms. */
export type CanvasPreview =
  | { shape: 'card'; fill: Colour; stroke: Colour; radius: number; bars: boolean }
  | { shape: 'orb' }

/**
 * The shape an Automerge content doc starts with, as the core's (`Schema` in components.rs): every
 * peer creates the same containers up front, so two never create one lazily at once.
 */
export type ContentSchema = { textField: string; maps: readonly string[]; lists: readonly string[] }

export type ComponentSpec = {
  kind: string
  /** What a person calls it: "Document", "Post-it". */
  label: string
  content: ContentSource
  /** For Automerge content: its starting shape. */
  schema?: ContentSchema
  sizes: Record<NodeMode | 'minimum', NodeSize>
  /** Shows transform handles when it is the one item selected. */
  resizable: boolean
  /** What it adds to `library` (Home), `search` and tags. */
  indexing: { library: boolean; search: boolean; tags: boolean }
  /** Which drops and pastes create it. Empty for the kinds that exist today. */
  creates: { mimeTypes: readonly string[]; extensions: readonly string[]; urlPatterns: readonly string[] }
  /** A copy shares the content (a doc) or duplicates it (a post-it). */
  copy: 'shared' | 'duplicate'
  canvas: CanvasPreview
  /** The right-click menu for a node in `mode`. */
  menu: (mode: NodeMode) => readonly MenuItem[]
  /** Its accessible name, from its content (the board's item list reads it). */
  name: (content: ContentDoc | undefined) => string
}

const CREATES_NOTHING = { mimeTypes: [], extensions: [], urlPatterns: [] }
const INDEXED = { library: true, search: true, tags: true }
const REMOVE: MenuItem = { action: 'remove', label: 'Remove from board', hint: 'Del', danger: true }

export const DOC: ComponentSpec = {
  kind: 'doc',
  label: 'Document',
  content: 'automerge',
  schema: { textField: 'title', maps: ['blocks', 'threads'], lists: ['tag_ids'] },
  sizes: { minimized: { w: 290, h: 230 }, expanded: { w: 760, h: 600 }, minimum: { w: 160, h: 100 } },
  resizable: true,
  indexing: INDEXED,
  creates: CREATES_NOTHING,
  copy: 'shared',
  canvas: { shape: 'card', fill: 'nodeBg', stroke: 'nodeBorder', radius: 10, bars: true },
  menu: (mode) => [
    { action: 'open-focus', label: 'Open in focus', hint: 'Enter' },
    { action: 'copy-link', label: 'Copy link' },
    { action: 'rename', label: 'Rename', hint: 'F2' },
    { action: 'toggle-mode', label: mode === 'expanded' ? 'Minimize' : 'Expand', hint: 'Space' },
    REMOVE,
  ],
  name: (content) => contentTitle(content) || 'Untitled document',
}

export const POSTIT: ComponentSpec = {
  kind: 'postit',
  label: 'Post-it',
  content: 'automerge',
  schema: { textField: 'text', maps: [], lists: [] },
  sizes: { minimized: { w: 180, h: 150 }, expanded: { w: 360, h: 300 }, minimum: { w: 100, h: 80 } },
  resizable: true,
  indexing: INDEXED,
  creates: CREATES_NOTHING,
  copy: 'duplicate',
  canvas: { shape: 'card', fill: 'postitBg', stroke: 'postitBorder', radius: 4, bars: false },
  menu: () => [
    { action: 'edit', label: 'Edit', hint: 'Enter' },
    { action: 'convert', label: 'Convert to document' },
    { action: 'remove', label: 'Delete note', hint: 'Del', danger: true },
  ],
  name: (content) => (postitText(content) ? `Post-it: ${postitText(content)}` : 'Empty post-it'),
}

// A todo list (#167): the title, its progress and the first open items minimized; the whole list,
// editable in place, expanded. Like a post-it its content belongs to its one node.
export const TODO: ComponentSpec = {
  kind: 'todo',
  label: 'Todo list',
  content: 'automerge',
  schema: { textField: 'title', maps: ['items'], lists: ['tag_ids'] },
  sizes: { minimized: { w: 260, h: 200 }, expanded: { w: 360, h: 420 }, minimum: { w: 180, h: 120 } },
  resizable: true,
  indexing: INDEXED,
  creates: CREATES_NOTHING,
  copy: 'duplicate',
  canvas: { shape: 'card', fill: 'nodeBg', stroke: 'nodeBorder', radius: 10, bars: true },
  menu: (mode) => [
    { action: 'edit', label: 'Edit', hint: 'Enter' },
    { action: 'toggle-mode', label: mode === 'expanded' ? 'Minimize' : 'Expand', hint: 'Space' },
    { action: 'remove', label: 'Delete list', hint: 'Del', danger: true },
  ],
  name: (content) => {
    const { done, total } = todoProgress(todoItems(content))
    return `Todo list: ${todoTitle(content) || 'Untitled'}, ${done} of ${total} done`
  },
}

// The 82 px orb and its caption: one fixed size, so no handles and no expanded mode.
const ORB_BOX = { w: 148, h: 136 }

export const SESSION: ComponentSpec = {
  kind: 'session',
  label: 'Agent session',
  content: 'none',
  sizes: { minimized: ORB_BOX, expanded: ORB_BOX, minimum: ORB_BOX },
  resizable: false,
  indexing: { library: false, search: false, tags: false },
  creates: CREATES_NOTHING,
  copy: 'shared',
  canvas: { shape: 'orb' },
  menu: () => [REMOVE],
  name: () => 'Agent session',
}

// A terminal (#182): fits 80×24 at the default font (13 px, 8 × 16 px cells) inside 8 px of padding
// and a 24 px header, and 20×5 at the minimum, as the core declares. Its folder and screen live in a
// machine-local `terminals` row; a copy is a new terminal in the same folder, not started. The view
// (#184) adds enter and expand; the lifecycle (#186) adds the rest.
const TERMINAL_BOX = { w: 656, h: 424 }

export const TERMINAL: ComponentSpec = {
  kind: 'terminal',
  label: 'Terminal',
  content: 'none',
  sizes: { minimized: TERMINAL_BOX, expanded: { w: 976, h: 616 }, minimum: { w: 176, h: 120 } },
  resizable: true,
  indexing: { library: false, search: false, tags: false },
  creates: CREATES_NOTHING,
  copy: 'duplicate',
  canvas: { shape: 'card', fill: 'nodeBg', stroke: 'nodeBorder', radius: 10, bars: true },
  menu: (mode) => [
    { action: 'edit', label: 'Enter terminal', hint: 'Enter' },
    { action: 'toggle-mode', label: mode === 'expanded' ? 'Minimize' : 'Expand', hint: 'Space' },
    REMOVE,
  ],
  name: () => 'Terminal',
}

/** Every component kind this build knows, in the order the canvas draws their previews. */
export const COMPONENTS: readonly ComponentSpec[] = [DOC, POSTIT, SESSION, TERMINAL, TODO]

const BY_KIND = new Map<string, ComponentSpec>(COMPONENTS.map((spec) => [spec.kind, spec]))

/** A kind from a newer build: drawn, named, movable, nothing more. */
export function placeholderSpec(kind: string): ComponentSpec {
  const box = { w: 240, h: 160 }
  return {
    kind,
    label: kind,
    content: 'none',
    sizes: { minimized: box, expanded: box, minimum: box },
    resizable: false,
    indexing: { library: false, search: false, tags: false },
    creates: CREATES_NOTHING,
    copy: 'shared',
    canvas: { shape: 'card', fill: 'nodeBg', stroke: 'connector', radius: 10, bars: false },
    menu: () => [],
    name: () => `Unsupported item: ${kind}`,
  }
}

const placeholders = new Map<string, ComponentSpec>()

/** The spec for a node's kind; the placeholder for a kind this build does not know. */
export function componentOf(kind: string): ComponentSpec {
  const known = BY_KIND.get(kind)
  if (known) return known
  let placeholder = placeholders.get(kind)
  if (!placeholder) {
    placeholder = placeholderSpec(kind)
    placeholders.set(kind, placeholder)
  }
  return placeholder
}

/** Whether this build knows `kind`. */
export const isKnownKind = (kind: unknown): kind is NodeKind => typeof kind === 'string' && BY_KIND.has(kind)
