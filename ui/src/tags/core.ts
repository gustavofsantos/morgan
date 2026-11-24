// The only module that calls the core for tags. Field names stay snake_case, like the `morgan mcp`
// tools' results; command arguments are camelCase, as Tauri maps them.
import { invokeCore } from '../transport'

/** A tag in the active tree. `count` is items tagged with it directly; `total` also counts descendants. */
export type TagNode = {
  id: string
  name: string
  path: string
  count: number
  total: number
  children: TagNode[]
}

/** A tag by id and full path (`catalog/sku`). */
export type TagRef = { id: string; path: string }

/** A board, doc or post-it that carries a tag. */
export type TaggedItem = { target_id: string; target_kind: 'board' | 'doc' | 'postit' | 'todo'; title: string }

export const tagsTree = () => invokeCore<TagNode[]>('tags_tree')
export const createTag = (parentId: string | null, name: string) =>
  invokeCore<string>('create_tag', { parentId, name })
export const renameTag = (tagId: string, name: string) => invokeCore<void>('rename_tag', { tagId, name })
/** A null `parentId` moves the tag to the root. */
export const moveTag = (tagId: string, parentId: string | null) => invokeCore<void>('move_tag', { tagId, parentId })
export const archiveTag = (tagId: string) => invokeCore<void>('archive_tag', { tagId })
export const mergeTag = (fromId: string, intoId: string) => invokeCore<void>('merge_tag', { fromId, intoId })
export const applyTag = (targetId: string, tagId: string) => invokeCore<void>('apply_tag', { targetId, tagId })
export const removeTag = (targetId: string, tagId: string) => invokeCore<void>('remove_tag', { targetId, tagId })
export const tagItems = (tagId: string) => invokeCore<TaggedItem[]>('tag_items', { tagId })
export const tagsOf = (targetId: string) => invokeCore<TagRef[]>('tags_of', { targetId })
/** Active boards, docs and post-its with no active tag. Boards come first. */
export const untaggedItems = () => invokeCore<TaggedItem[]>('untagged_items')
/** One active tag on one item, flat. A board, doc or post-it has one row per tag. */
export type ItemTag = { target_id: string; id: string; path: string }
/** Every active item tag in one call, for node chips and Home. Sorted by item, then path. */
export const itemTags = () => invokeCore<ItemTag[]>('item_tags')
/** How many boards each placed doc or post-it sits on. Unplaced content is left out. */
export const boardCounts = () => invokeCore<{ content_id: string; boards: number }[]>('board_counts')
