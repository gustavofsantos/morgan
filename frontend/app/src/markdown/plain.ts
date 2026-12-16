/** A note's text without its Markdown marks, for the places that show it as one line: ⌘K, toasts, links. */

const FENCE = /^\s*(`{3,}|~{3,})/

/** One line without its marks: `**bold**` reads "bold", `# Título` reads "Título". */
export function plain(line: string): string {
  return line
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/, '')
    .replaceAll(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replaceAll(/(^|[^\w*])[*_](\S(?:.*?\S)?)[*_](?=$|[^\w*])/g, '$1$2')
    .replaceAll(/`([^`]+)`/g, '$1')
    .replaceAll(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
}

/** The lines worth reading: fences and the code inside them are left out, the rest without marks. */
export function plainLines(text: string): string[] {
  let inFence = false
  const out: string[] = []
  for (const line of text.split('\n')) {
    if (FENCE.test(line)) inFence = !inFence
    else if (!inFence) out.push(plain(line))
  }
  return out
}

/** A note's title as one plain line: its first line without marks. */
export const plainTitle = (text: string) => (plainLines(text.trim()).find((line) => line.trim() !== '') ?? '').trim()
