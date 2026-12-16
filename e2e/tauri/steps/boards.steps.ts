import { After, AfterAll, Before, Given, type DataTable } from '@wdio/cucumber-framework'
import { browser } from '@wdio/globals'

import { call, disconnect, type Board, type Card } from '../support/morgan.ts'
import { reset, scenario } from '../support/scenario.ts'
import { boardOnHome, home } from '../support/screen.ts'

/** Boards are set up the way an agent would, over MCP, and archived after each scenario. */

async function create(title: string, layout: 'taskboard' | 'whiteboard') {
  const board = await call<Board>('boards_create', { title, layout })
  scenario.board = { address: board.address, title }
  return board
}

async function withToken<T>(board: string, work: (token: string) => Promise<T>): Promise<T> {
  const { token } = await call<{ token: string }>('token_acquire', { board })
  try {
    return await work(token)
  } finally {
    await call('token_release', { token })
  }
}

Given('o taskboard {string} com os cartões:', async (title: string, table: DataTable) => {
  const board = await create(title, 'taskboard')
  const rows = table.hashes()
  // A new card goes to the top of its column, so the last row is written first.
  await withToken(board.address, async (token) => {
    for (const row of rows.toReversed()) {
      const column = board.columns.find((each) => each.name === row.coluna)
      if (column == null) throw new Error(`o taskboard não tem a coluna "${row.coluna}"`)
      const made = await call<Card>('note_create', { token, board: board.address, text: row.cartão, column: column.id })
      scenario.notes.set(row.cartão ?? '', made.address)
    }
  })
})

Given('o whiteboard {string} com as notas:', async (title: string, table: DataTable) => {
  const board = await create(title, 'whiteboard')
  await withToken(board.address, async (token) => {
    for (const [index, row] of table.hashes().entries()) {
      const made = await call<Card>('note_create', { token, board: board.address, text: row.nota, x: 120 + index * 260, y: 160 })
      scenario.notes.set(row.nota ?? '', made.address)
    }
  })
})

Given('que eu abri o quadro {string}', async (title: string) => {
  await home().click()
  const open = boardOnHome(title)
  await open.waitForClickable()
  await open.click()
  await browser.waitUntil(async () => (await browser.getUrl()).includes('#/board/'), { timeoutMsg: `o quadro "${title}" não abriu` })
})

Before(() => {
  reset()
})

After(async () => {
  const board = scenario.board
  if (board == null) return
  await browser.keys('Escape')
  await home().click()
  await withToken(board.address, (token) => call('archive', { token, uri: board.address }))
})

AfterAll(async () => {
  await disconnect()
})
