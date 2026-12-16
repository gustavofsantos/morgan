/** What a scenario set up, for the steps after it: the board it opened and its notes by title. */
export interface Scenario {
  board: { address: string; title: string } | null
  notes: Map<string, string>
}

export const scenario: Scenario = { board: null, notes: new Map() }

export function reset() {
  scenario.board = null
  scenario.notes = new Map()
}

export function boardAddress(): string {
  if (scenario.board == null) throw new Error('nenhum quadro neste cenário')
  return scenario.board.address
}

export function noteAddress(title: string): string {
  const address = scenario.notes.get(title)
  if (address == null) throw new Error(`nenhuma nota "${title}" neste cenário`)
  return address
}
