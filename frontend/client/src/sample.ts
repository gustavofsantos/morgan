import type { Board, Command, Line, Note, NoteInit, Written } from '@morgan/protocol'

import type { MemoryClient } from './memory'
import { createMemoryClient } from './memory'

/** The canvas's sample shop, in an in-memory Morgan: what `pnpm web` and the Storybook stories show. */
export interface Sample {
  client: MemoryClient
  /** "Lançamento da liquidação de verão": a whiteboard of every colour, with lines and an agent's note. */
  summer: Board
  /** "Fluxo de devoluções e trocas": a small whiteboard. */
  returns: Board
  /** "Tarefas da liquidação": a taskboard with cards in every column, one sent from the summer board. */
  tasks: Board
  /** The summer board's notes, by the first words of their text, with their addenda as written. */
  notes: Record<string, Note>
}

/** The agent that wrote in the sample, as Configurações lists it. */
export const SAMPLE_AGENT = 'Claude Code'

const SUMMER: (NoteInit & { key: string })[] = [
  { key: 'policy', text: 'Política de devoluções\nTroca em 30 dias, com etiqueta.\nPeças em promoção também.', color: 'yellow', x: 0, y: 0 },
  { key: 'stock', text: 'Confirmar estoque das bermudas', color: 'green', x: 340, y: -40 },
  { key: 'banner', text: 'Banner da home\nFoto da coleção de praia, texto curto.', color: 'pink', x: 680, y: 10 },
  { key: 'email', text: 'E-mail para a base de clientes na véspera', color: 'orange', x: 340, y: 160 },
  { key: 'prices', text: 'Revisar preços de 40% e 50%', color: 'purple', x: 0, y: 220 },
  { key: 'shipping', text: 'Frete grátis acima de R$ 199?', color: 'graphite', x: 680, y: 220 },
]

const RETURNS: NoteInit[] = [
  { text: 'Cliente pede a troca pelo site', color: 'yellow', x: 0, y: 0 },
  { text: 'Etiqueta de postagem por e-mail', color: 'blue', x: 340, y: 0 },
]

/** Cards by column, top first. */
const CARDS: Record<string, string[]> = {
  maybe: ['Cupom para quem comprou no inverno'],
  doing: ['Fotos da coleção de praia\nEstúdio na terça, modelos confirmadas.', 'Texto das páginas de produto'],
  done: ['Definir datas da liquidação'],
  later: ['Pesquisa de satisfação', 'Vitrine da loja física', 'Parceria com influenciadoras', 'Liquidação de inverno'],
}

/** The addenda of "Política de devoluções": three authors, one link. */
const POLICY_ADDENDA: { agent?: string; text: string }[] = [
  { text: 'Combinado com o atendimento: trocas só pelo site.' },
  { agent: SAMPLE_AGENT, text: 'Branch feat/politica-trocas, PR https://github.com/loja/site/pull/42' },
  { agent: 'Gemini', text: 'Revisei o texto do rodapé com a política nova.' },
]

/** Seven addenda on one note: the collapsed note still shows three sheets. */
const STOCK_ADDENDA = [
  'Bermudas azuis: 120 peças', 'Bermudas verdes: 80 peças', 'Bermudas estampadas: 45 peças', 'Reposição chega na sexta',
  'Fornecedor confirmou o prazo', 'Loja física pediu 30 peças', 'Conferido com o financeiro',
]

async function run<T>(client: MemoryClient, command: Command): Promise<T> {
  return (await client.request(command)) as T
}

async function board(client: MemoryClient, title: string, layout: Board['layout']): Promise<Board> {
  return (await run<Written<Board>>(client, { cmd: 'createBoard', args: { title, layout } })).value
}

async function note(client: MemoryClient, at: string, init: NoteInit): Promise<Note> {
  return (await run<Written<Note>>(client, { cmd: 'createNote', args: { board: at, note: init } })).value
}

async function line(client: MemoryClient, from: Note, to: Note): Promise<Line> {
  return (await run<Written<Line>>(client, { cmd: 'createLine', args: { board: from.boardId, from: from.id, to: to.id } })).value
}

/** Cards go to the top of their column, so each column's list is written bottom first. */
async function fillTasks(client: MemoryClient, tasks: Board): Promise<void> {
  for (const [column, texts] of Object.entries(CARDS)) {
    for (const text of texts.toReversed()) await note(client, tasks.id, { text, x: 0, y: 0, column })
  }
}

async function addenda(client: MemoryClient, notes: Record<string, Note>): Promise<void> {
  for (const { agent, text } of POLICY_ADDENDA) {
    const command = { cmd: 'addAddendum', args: { note: notes.policy.id, text } } as const
    await (agent == null ? client.request(command) : client.asAgent(agent, command))
  }
  for (const text of STOCK_ADDENDA) await run(client, { cmd: 'addAddendum', args: { note: notes.stock.id, text } })
  for (const key of ['policy', 'stock']) {
    notes[key] = await run<Note>(client, { cmd: 'read', args: { uri: notes[key].address } })
  }
}

/** Builds the sample shop: three boards, notes of every colour, lines, cards and an agent's work. */
export async function createSample(): Promise<Sample> {
  const client = createMemoryClient()
  const tasks = await board(client, 'Tarefas da liquidação', 'taskboard')
  await fillTasks(client, tasks)
  const returns = await board(client, 'Fluxo de devoluções e trocas', 'whiteboard')
  for (const init of RETURNS) await note(client, returns.id, init)
  const summer = await board(client, 'Lançamento da liquidação de verão', 'whiteboard')
  const notes: Record<string, Note> = {}
  for (const { key, ...init } of SUMMER) notes[key] = await note(client, summer.id, init)
  await line(client, notes.policy, notes.stock)
  await line(client, notes.stock, notes.banner)
  await line(client, notes.stock, notes.email)
  const agent = { cmd: 'createNote', args: { board: summer.id, note: { text: 'Ideia do agente: contagem regressiva no topo do site', x: 1020, y: 40 } } } as const
  notes.agent = ((await client.asAgent(SAMPLE_AGENT, agent)) as Written<Note>).value
  const sent = await note(client, summer.id, { text: 'Avisar o atendimento sobre as trocas', color: 'blue', x: 1020, y: 220 })
  await run(client, { cmd: 'addAddendum', args: { note: sent.id, text: 'A Ana prefere receber por e-mail.' } })
  await run(client, { cmd: 'sendNote', args: { note: sent.id, board: tasks.id } })
  await addenda(client, notes)
  return { client, summer, returns, tasks, notes }
}
