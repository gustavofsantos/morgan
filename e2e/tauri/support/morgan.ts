import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

/**
 * Morgan as an agent sees it: `morgan mcp` against the same daemon (and database) as the app under test.
 * Scenarios set up their boards and check what was saved through it, so a step that passes in the window
 * also passed in the database.
 */

export interface Addendum { address: string; text: string; author: { kind: 'agent' | 'person'; name?: string } }
export interface Card {
  address: string; id: string; text: string; column: string | null; order: string | null
  color: string; priority?: string; x: number; y: number; w: number; h: number; addenda: Addendum[]
}
export interface Column { id: string; name: string }
export interface Board { address: string; id: string; title: string; layout: 'whiteboard' | 'taskboard'; columns: Column[] }
export interface Line { address: string; from: string; to: string }
export interface Diagram { address: string; title: string }
export interface Content { board: Board; notes: Card[]; lines: Line[]; diagrams: Diagram[] }

let client: Promise<Client> | null = null

function connect(): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.env.MORGAN_BIN ?? 'morgan',
    args: ['mcp'],
    env: { ...(process.env as Record<string, string>) },
  })
  const morgan = new Client({ name: 'cenários', version: '1' })
  return morgan.connect(transport).then(() => morgan)
}

/** Calls an MCP tool and gives back the `value` of its answer. */
export async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  client ??= connect()
  const result = await (await client).callTool({ name, arguments: args })
  const [first] = result.content as { type: string; text: string }[]
  if (result.isError === true) throw new Error(`${name}: ${first?.text}`)
  const body = JSON.parse(first?.text ?? 'null') as { value?: T } | T
  return (body as { value?: T }).value ?? (body as T)
}

export async function disconnect() {
  const open = client
  client = null
  await (await open)?.close()
}

export const read = (address: string) => call<Content>('read', { uri: address })

/** The first line of a note's text, which is how the app shows it and how scenarios name it. */
export const titleOf = (card: Pick<Card, 'text'>) => card.text.split('\n')[0] ?? ''

/** The cards of a taskboard column, top first, by title. */
export async function columnOf(board: string, name: string): Promise<string[]> {
  const { board: { columns }, notes } = await read(board)
  const column = columns.find((each) => each.name === name)
  if (column == null) throw new Error(`o quadro não tem a coluna "${name}"`)
  return notes
    .filter((note) => note.column === column.id)
    .toSorted((a, b) => ((a.order ?? '') < (b.order ?? '') ? -1 : 1))
    .map(titleOf)
}

/** A note of a board by its title (first line), or undefined. */
export async function noteOf(board: string, title: string): Promise<Card | undefined> {
  const { notes } = await read(board)
  return notes.find((note) => titleOf(note) === title)
}

/** The boards that are not archived, as `boards_list` gives them. */
export const boards = () => call<Board[]>('boards_list', {})

/** Runs `work` with a write token of the board, released after. */
export async function withToken<T>(board: string, work: (token: string) => Promise<T>): Promise<T> {
  const { token } = await call<{ token: string }>('token_acquire', { board })
  try {
    return await work(token)
  } finally {
    await call('token_release', { token })
  }
}
