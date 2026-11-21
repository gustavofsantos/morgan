// Creates a tag path through the core: every missing segment is created under its parent, and
// existing segments are reused. Only the tag input calls this, and only after an explicit create.
import { createTag, tagsTree, type TagRef } from './core'
import { flattenTree, normalizePath } from './tagOptions'

export async function createTagPath(path: string): Promise<TagRef> {
  const normalized = normalizePath(path)
  if (!normalized) throw new Error('A tag needs a name')
  const known = flattenTree(await tagsTree())
  let parentId: string | null = null
  let current = ''
  for (const segment of normalized.split('/')) {
    current = current ? `${current}/${segment}` : segment
    const existing = known.find((tag) => tag.path.toLowerCase() === current.toLowerCase())
    if (existing) {
      parentId = existing.id
      continue
    }
    parentId = await createTag(parentId, segment)
    known.push({ id: parentId, path: current })
  }
  return { id: parentId ?? '', path: current }
}
