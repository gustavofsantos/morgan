/**
 * Keys as the scenarios name them, for WebDriver. "⌘" is Control: the app takes either, and the window
 * under test is on Linux or Windows.
 */
const names: Record<string, string> = {
  Esc: 'Escape', Enter: 'Enter', Delete: 'Delete', Tab: 'Tab', Shift: 'Shift', '⌘': 'Control', '⇧': 'Shift',
  '↑': 'ArrowUp', '↓': 'ArrowDown', '←': 'ArrowLeft', '→': 'ArrowRight',
}

/** "⌘K" → [Control, k]; "⇧⌘Z" → [Shift, Control, z]; "Esc" → [Escape]. */
export function chord(written: string): string[] {
  if (names[written] != null) return [names[written]]
  const keys: string[] = []
  let rest = written
  while (rest.length > 0) {
    const mark = [...rest][0] ?? ''
    if (mark === '⌘' || mark === '⇧') {
      keys.push(names[mark] ?? '')
      rest = rest.slice(mark.length)
    } else {
      keys.push(names[rest] ?? rest.toLowerCase())
      rest = ''
    }
  }
  return keys
}
