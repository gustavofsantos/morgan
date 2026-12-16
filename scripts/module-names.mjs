// Two modules whose import paths differ only in case or extension (Blocks.tsx and blocks.ts)
// resolve to the same file on macOS, which ignores case: the build there picks the wrong one.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--deduplicate', 'frontend', 'shells/tauri/web'], { encoding: 'utf8' })
  .split('\n')
  .filter((file) => /\.(ts|tsx|js|jsx|mjs)$/.test(file) && existsSync(file))
const byModule = Map.groupBy(files, (file) => file.replace(/\.[^./]+$/, '').toLowerCase())
const clashes = [...byModule.values()].filter((group) => group.length > 1)
for (const group of clashes) console.error(`Mesmo módulo para o import: ${group.join(', ')}`)
process.exit(clashes.length > 0 ? 1 : 0)
