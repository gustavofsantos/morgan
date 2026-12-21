import type { Agent, Board, Command, Diagram, Line, Note, NoteInit, Priority, Task, TaskInit, Written } from '@morgan/protocol'

import type { MemoryClient } from './memory'
import { createMemoryClient } from './memory'

/** The canvas's sample shop, in an in-memory Morgan: what `pnpm web` and the Storybook stories show. */
export interface Sample {
  client: MemoryClient
  /** "Lançamento da liquidação de verão": a whiteboard of every colour, with lines and an agent's note. */
  summer: Board
  /** "Fluxo de devoluções e trocas": a small whiteboard. */
  returns: Board
  /** "Tarefas da liquidação": a taskboard with tasks in every status, one made from a summer note, three with agents. */
  tasks: Board
  /** The agents of the sample's mailboxes: "Textos" (#textos-loja) and "Catálogo" (#catalogo). */
  agents: Agent[]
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
  { key: 'shipping', text: 'Frete grátis acima de R$ 199?', color: 'white', x: 680, y: 220 },
]

const RETURNS: NoteInit[] = [
  { text: 'Cliente pede a troca pelo site', color: 'yellow', x: 0, y: 0 },
  { text: 'Etiqueta de postagem por e-mail', color: 'blue', x: 340, y: 0 },
]

/** Tasks by status, top first. */
const TASKS: Record<string, string[]> = {
  backlog: ['Cupom para quem comprou no inverno', 'Pesquisa de satisfação', 'Parceria com influenciadoras', 'Liquidação de inverno'],
  todo: ['Vitrine da loja física'],
  'in-progress': ['Fotos da coleção de praia\nEstúdio na terça, modelos confirmadas.', 'Texto das páginas de produto\nDescrições curtas, com medidas.'],
  'in-review': ['E-mail de confirmação do pedido'],
  done: ['Definir datas da liquidação'],
}

/** The tasks with a priority. */
const PRIORITY: Record<string, Priority> = {
  'Cupom para quem comprou no inverno': 'high',
  'Texto das páginas de produto': 'urgent',
  'Fotos da coleção de praia': 'high',
  'Vitrine da loja física': 'medium',
  'Pesquisa de satisfação': 'low',
  'Liquidação de inverno': 'low',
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

/** A frame of the returns board, with the flow template's types and five members joined by typed connections. */
async function returnsFlow(client: MemoryClient, returns: Board): Promise<void> {
  const args = { board: returns.id, title: 'Fluxo de devoluções', purpose: 'Do pedido ao reembolso ou à troca', template: 'fluxo', x: 720, y: 60 }
  const { value: diagram } = await run<Written<Diagram>>(client, { cmd: 'createDiagram', args })
  const typeOf = (name: string) => diagram.notation.nodeTypes.find((type) => type.name === name)?.id ?? ''
  const edgeOf = (name: string) => diagram.notation.edgeTypes.find((type) => type.name === name)?.id ?? ''
  const member = async (text: string, type: string, at: { x: number; y: number }): Promise<Note> => (await run<Written<Note>>(client, {
    cmd: 'createMember', args: { diagram: diagram.id, member: { nodeType: typeOf(type), text, ...at } },
  })).value
  const first = await member('Pedido de troca recebido', 'etapa', { x: 40, y: 120 })
  const check = await member('Peça em bom estado?', 'decisão', { x: 300, y: 120 })
  const swap = await member('Enviar etiqueta de troca', 'etapa', { x: 560, y: 120 })
  const refund = await member('Reembolsar o cliente', 'etapa', { x: 300, y: 330 })
  const end = await member('Troca concluída', 'fim', { x: 560, y: 330 })
  const joins: [Note, Note, string][] = [
    [first, check, 'segue para'], [check, swap, 'se sim'], [check, refund, 'se não'], [swap, end, 'segue para'], [refund, end, 'segue para'],
  ]
  for (const [from, to, edge] of joins) {
    await run(client, { cmd: 'createEdge', args: { diagram: diagram.id, from: from.id, to: to.id, edge_type: edgeOf(edge), arrow: null, label: null } })
  }
}

async function task(client: MemoryClient, board: Board, init: TaskInit): Promise<Task> {
  return (await run<Written<Task>>(client, { cmd: 'createTask', args: { board: board.id, task: init } })).value
}

/** Tasks go to the top of their status, so each status's list is written bottom first. */
async function fillTasks(client: MemoryClient, tasks: Board): Promise<Task[]> {
  await run(client, { cmd: 'addStatus', args: { board: tasks.id, name: 'In Review', category: 'started', index: null } })
  const made: Task[] = []
  for (const [status, texts] of Object.entries(TASKS)) {
    for (const text of texts.toReversed()) {
      const [title, description = ''] = text.split('\n')
      made.push(await task(client, tasks, { title, description, status, priority: PRIORITY[title] }))
    }
  }
  return made
}

/** Two mailboxes, and three tasks given to their agents: one waiting, one asking, one ready for review. */
async function delegate(client: MemoryClient, made: Task[]): Promise<Agent[]> {
  const agent = async (name: string, mailbox: string) =>
    (await run<Written<Agent>>(client, { cmd: 'createAgent', args: { agent: { name, mailbox } } })).value
  const texts = await agent('Textos', 'textos-loja')
  const catalog = await agent('Catálogo', 'catalogo')
  const give = async (title: string, to: Agent) => {
    const found = made.find((known) => known.title === title)
    const patch = { assignee: { kind: 'agent', id: to.id } } as const
    return (await run<Written<Task>>(client, { cmd: 'updateTask', args: { task: found?.id ?? '', patch } })).value
  }
  const answer = async (given: Task, to: Agent, body: string) => client.asAgent(to.name, {
    cmd: 'postMessage', args: { agent: to.id, thread: given.threadId, subject: null, body },
  })
  await give('Vitrine da loja física', catalog)
  await answer(await give('Texto das páginas de produto', texts), texts, 'Escrevi 12 das 20 descrições. As medidas das bermudas não estão na planilha: pode me mandar?')
  await answer(await give('E-mail de confirmação do pedido', texts), texts, 'O e-mail novo está no branch feat/confirmacao. Pode revisar o texto?')
  return [texts, catalog]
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

/** Builds the sample shop: three boards, notes of every colour, lines, tasks, two mailboxes and an agent's work. */
export async function createSample(): Promise<Sample> {
  const client = createMemoryClient()
  const tasks = await board(client, 'Tarefas da liquidação', 'taskboard')
  const agents = await delegate(client, await fillTasks(client, tasks))
  const returns = await board(client, 'Fluxo de devoluções e trocas', 'whiteboard')
  for (const init of RETURNS) await note(client, returns.id, init)
  await returnsFlow(client, returns)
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
  const made = await run<Written<Task>>(client, { cmd: 'createTaskFromNote', args: { note: sent.id, board: tasks.id } })
  await run(client, { cmd: 'moveTask', args: { task: made.value.id, status: 'todo', index: 0 } })
  await addenda(client, notes)
  return { client, summer, returns, tasks, agents, notes }
}
