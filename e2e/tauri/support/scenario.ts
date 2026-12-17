/** What a scenario set up, for the steps after it: its boards and notes by title, the board it opened. */
export interface Scenario {
  /** The board the steps act on: the one opened last, or else the one set up last. */
  board: { address: string; title: string } | null
  /** Every board the scenario made, by title, archived after it. */
  boards: Map<string, string>
  notes: Map<string, string>
  /** A write token an agent holds across steps, released after the scenario. */
  token: string | null
}

export const scenario: Scenario = { board: null, boards: new Map(), notes: new Map(), token: null }

export function reset() {
  scenario.board = null
  scenario.boards = new Map()
  scenario.notes = new Map()
  scenario.token = null
}

export function boardAddress(title?: string): string {
  if (title != null) {
    const address = scenario.boards.get(title)
    if (address == null) throw new Error(`nenhum quadro "${title}" neste cenário`)
    return address
  }
  if (scenario.board == null) throw new Error('nenhum quadro neste cenário')
  return scenario.board.address
}

export function noteAddress(title: string): string {
  const address = scenario.notes.get(title)
  if (address == null) throw new Error(`nenhuma nota "${title}" neste cenário`)
  return address
}
