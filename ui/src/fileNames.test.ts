// macOS and Windows checkouts are case-insensitive: `./TagInput` there can open `tagInput.ts`
// instead of `TagInput.tsx`, and the build fails only on those machines (Linux CI never sees it).
// No two source files may resolve to the same module when case is ignored.
import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '.')

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? files(path) : [relative(root, path)]
  })
}

/** Paths that are one module on a case-insensitive disk: same path without `.ts`/`.tsx`, ignoring case. */
export function caseCollisions(paths: readonly string[]): string[][] {
  const groups = new Map<string, string[]>()
  for (const path of paths) {
    const key = path.replace(/\.tsx?$/, '').toLowerCase()
    groups.set(key, [...(groups.get(key) ?? []), path])
  }
  return [...groups.values()].filter((group) => group.length > 1)
}

describe('source file names', () => {
  it('finds files that only differ in case, as modules', () => {
    expect(caseCollisions(['board/Board.tsx', 'board/board.css', 'tags/TagInput.tsx', 'tags/tagInput.ts', 'a/x.ts'])).toEqual([['tags/TagInput.tsx', 'tags/tagInput.ts']])
  })

  it('has no two modules that a case-insensitive disk would mix up', () => {
    expect(caseCollisions(files(root))).toEqual([])
  })
})
