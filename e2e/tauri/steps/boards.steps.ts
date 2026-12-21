import { After, AfterAll, Before, Given, type DataTable } from '@wdio/cucumber-framework'
import { browser } from '@wdio/globals'

import { boards, call, disconnect, statusId, withToken, type Board, type Card, type Task } from '../support/morgan.ts'
import { reset, scenario } from '../support/scenario.ts'
import { boardOnHome, home } from '../support/screen.ts'
import { shotAfter } from '../support/shots.ts'

/** Boards are set up the way an agent would, over MCP, and archived after each scenario. */

async function create(title: string, layout: 'taskboard' | 'whiteboard') {
  const board = await call<Board>('boards_create', { title, layout })
  scenario.board = { address: board.address, title }
  scenario.boards.set(title, board.address)
  return board
}

/** Adds the notes of a table: `note`, and optionally `largura`, `altura`, `x`, `y` and `cor`. */
/** A number from a table cell; an empty cell or a missing column is none. */
const numberIn = (cell: string | undefined) => (cell == null || cell.trim() === '' ? undefined : Number(cell))

async function addNotes(board: string, rows: Record<string, string>[]) {
  await withToken(board, async (token) => {
    for (const [index, row] of rows.entries()) {
      const text = row.nota ?? ''
      const at = { x: numberIn(row.x) ?? 120 + index * 320, y: numberIn(row.y) ?? 160 }
      const made = await call<Card>('note_create', { token, board, text, ...at })
      const w = numberIn(row.largura)
      const h = numberIn(row.altura)
      const size = { ...(w == null ? {} : { w }), ...(h == null ? {} : { h }) }
      const color = row.cor == null || row.cor === '' ? {} : { color: row.cor }
      if (Object.keys(size).length + Object.keys(color).length > 0) await call('note_update', { token, note: made.address, ...size, ...color })
      scenario.notes.set(text.split('\n')[0] ?? '', made.address)
    }
  })
}

/** Adds the tasks of a table: `status`, `tarefa` and optionally `prioridade` (none, urgent, high, medium, low). */
Given('o taskboard {string} com as tarefas:', async (title: string, table: DataTable) => {
  const board = await create(title, 'taskboard')
  const rows = table.hashes()
  // A new task goes to the top of its status, so the last row is written first.
  await withToken(board.address, async (token) => {
    for (const row of rows.toReversed()) {
      const status = statusId(board, row.status ?? '')
      const priority = row.prioridade == null || row.prioridade === '' ? {} : { priority: row.prioridade }
      const made = await call<Task>('task_create', { token, board: board.address, title: row.tarefa, status, ...priority })
      scenario.notes.set(row.tarefa ?? '', made.address)
    }
  })
})

Given('o taskboard {string}', async (title: string) => {
  await create(title, 'taskboard')
})

Given('o whiteboard {string}', async (title: string) => {
  await create(title, 'whiteboard')
})

Given('o whiteboard {string} com as notas:', async (title: string, table: DataTable) => {
  const board = await create(title, 'whiteboard')
  await addNotes(board.address, table.hashes())
})

Given('o whiteboard {string} com a nota:', async (title: string, text: string) => {
  const board = await create(title, 'whiteboard')
  await addNotes(board.address, [{ nota: text }])
})

Given('uma linha de {string} para {string}', async (from: string, to: string) => {
  const board = scenario.board?.address ?? ''
  await withToken(board, (token) => call('line_create', { token, from: scenario.notes.get(from), to: scenario.notes.get(to) }))
})

Given('que eu abri o quadro {string}', async (title: string) => {
  await home().click()
  const open = boardOnHome(title)
  await open.waitForClickable()
  await open.click()
  await browser.waitUntil(async () => (await browser.getUrl()).includes('#/board/'), { timeoutMsg: `o quadro "${title}" não abriu` })
  const address = scenario.boards.get(title)
  if (address != null) scenario.board = { address, title }
})

Before(() => {
  reset()
})

After(async (world) => {
  await shotAfter(world.pickle.name, world.result?.status === 'FAILED')
  if (scenario.token != null) await call('token_release', { token: scenario.token }).catch(() => undefined)
  await browser.keys('Escape')
  // A menu or the statuses left open cover the side menu: a press on their dimmed backdrop closes them.
  await browser.execute(() => {
    for (const scrim of document.querySelectorAll('.picker-scrim')) scrim.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  })
  await home().click()
  // The run has a Morgan of its own: every scenario leaves it with no board, whoever made them.
  for (const { address } of await boards()) {
    await withToken(address, (token) => call('archive', { token, uri: address })).catch(() => undefined)
  }
})

AfterAll(async () => {
  await disconnect()
})
