import { expect, test, type Locator, type Page } from '@playwright/test'

/** The sample's returns board: a flow diagram with five members and five typed connections. */
const BOARD = 'Fluxo de devoluções e trocas'
const FRAME = 'Diagrama Fluxo de devoluções'
const FIRST = 'Pedido de troca recebido'
const LONG = `${FIRST}\nO cliente comprou a peça na liquidação de verão, usou uma vez, guardou a etiqueta original e quer saber se a loja aceita a troca pelo correio, com envio pago pelo próprio cliente, em até trinta dias depois da compra.`

async function openBoard(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: BOARD, exact: true }).first().click()
  await expect(page.getByRole('region', { name: FRAME })).toBeVisible()
}

const member = (page: Page, text: string): Locator => page.locator('.note.member', { hasText: text })
const typedLines = (page: Page): Locator => page.locator('.line.typed')

/** Moves a note by the mouse: from its middle, to `dx` pixels away. */
async function drag(page: Page, note: Locator, dx: number, dy: number) {
  const box = await note.boundingBox()
  if (box == null) throw new Error('the note is not on screen')
  const from = { x: box.x + box.width / 2, y: box.y + 30 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 12 })
  await page.mouse.up()
}

test.use({ viewport: { width: 1440, height: 900 } })

test.describe('diagrams', () => {
  // T3: dragging a member out of the frame does not take it out; "Tirar do diagrama" does, and its typed lines turn common.
  test('T3: a member dragged out stays a member until "Tirar do diagrama"', async ({ page }) => {
    await openBoard(page)
    const first = member(page, FIRST)
    await expect(typedLines(page)).toHaveCount(5)

    await drag(page, first, -330, 0)
    await expect(first).toHaveClass(/member/)

    await first.click()
    await page.getByRole('button', { name: 'Tirar do diagrama' }).click()
    await expect(member(page, FIRST)).toHaveCount(0)
    await expect(page.locator('.note', { hasText: FIRST })).toHaveCount(1)
    await expect(typedLines(page)).toHaveCount(4)
  })

  // T4: Desfazer brings back the state before "Tirar do diagrama".
  test('T4: Desfazer restores the membership and the typed lines', async ({ page }) => {
    await openBoard(page)
    // The wall opens with its top members under the top edge, where the colour bar cannot be reached: pan a little.
    await page.mouse.move(720, 450)
    await page.mouse.wheel(0, -240)
    const first = member(page, FIRST)
    await first.click()
    await page.getByRole('button', { name: 'Tirar do diagrama' }).click()
    await expect(member(page, FIRST)).toHaveCount(0)

    await page.keyboard.press('Control+z')
    await expect(member(page, FIRST)).toHaveCount(1)
    await expect(typedLines(page)).toHaveCount(5)
  })

  // T11: three lines and an ellipsis on the wall; the whole text while it is written.
  test('T11: a long member shows three lines with an ellipsis, and all of its text when written', async ({ page }) => {
    await openBoard(page)
    const first = member(page, FIRST)
    await first.dblclick()
    const field = page.getByRole('textbox', { name: 'Texto da nota' })
    await field.fill(LONG)
    await expect(field).toHaveValue(LONG)
    await page.keyboard.press('Control+Enter')

    const text = first.locator('.member-text')
    await expect(text).toBeVisible()
    const shown = await text.evaluate((element) => ({
      clamp: getComputedStyle(element).webkitLineClamp,
      cut: element.scrollHeight > element.clientHeight,
      lines: Math.round(element.clientHeight / parseFloat(getComputedStyle(element).lineHeight)),
    }))
    expect(shown).toEqual({ clamp: '3', cut: true, lines: 3 })
    await expect(first).toHaveClass(/member/)
  })

  // T14: a connection made only from the keyboard: select, Enter, arrows, Enter, Enter; Esc cancels.
  test('T14: a typed connection is made from the keyboard alone', async ({ page }) => {
    await openBoard(page)
    const before = await typedLines(page).count()
    await member(page, FIRST).click()
    await page.keyboard.press('Enter')
    const panel = page.getByRole('dialog', { name: /Conectar/ })
    await expect(panel).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)

    await page.keyboard.press('Enter')
    await expect(panel).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(panel).toContainText('como')
    await page.keyboard.press('Enter')
    await expect(panel).toHaveCount(0)
    await expect(typedLines(page)).toHaveCount(before + 1)
  })

  // T15: an agent's batch is one step of Desfazer; once its items were edited, the notice asks again first.
  test('T15: an agent batch is undone as one step, and asks first after an item was edited', async ({ page }) => {
    await openBoard(page)
    const ids = await page.evaluate(async (title) => {
      const morgan = (globalThis as unknown as { __morgan: any }).__morgan
      const boards = await morgan.request({ cmd: 'listBoards' })
      const board = boards.find((item: { title: string }) => item.title === title)
      const content = await morgan.request({ cmd: 'openBoard', args: { board: board.id } })
      return { board: board.id, diagram: content.diagrams[0].id, revision: content.diagrams[0].revision }
    }, BOARD)
    await page.evaluate(async (ids) => {
      const morgan = (globalThis as unknown as { __morgan: any }).__morgan
      const work = morgan.startWork('Claude Code', ids.board)
      await morgan.asAgent('Claude Code', { cmd: 'diagramApply', args: {
        diagram: ids.diagram, revision: ids.revision,
        batch: [
          { op: 'member_add', tipo: 'etapa', texto: 'Registrar o motivo da troca' },
          { op: 'member_add', tipo: 'etapa', texto: 'Avisar a logística' },
        ],
      } })
      morgan.endWork(work.id)
    }, ids)

    const notice = page.getByRole('status')
    await expect(notice).toContainText('Claude Code alterou')
    await expect(member(page, 'Registrar o motivo da troca')).toHaveCount(1)
    await expect(member(page, 'Avisar a logística')).toHaveCount(1)
    await notice.getByRole('button', { name: 'Desfazer' }).click()
    await expect(member(page, 'Registrar o motivo da troca')).toHaveCount(0)
    await expect(member(page, 'Avisar a logística')).toHaveCount(0)
    await expect(typedLines(page)).toHaveCount(5)
  })

  test('T15: after an item of the batch was edited, Desfazer asks again before it reverts', async ({ page }) => {
    await openBoard(page)
    const ids = await page.evaluate(async (title) => {
      const morgan = (globalThis as unknown as { __morgan: any }).__morgan
      const boards = await morgan.request({ cmd: 'listBoards' })
      const board = boards.find((item: { title: string }) => item.title === title)
      const content = await morgan.request({ cmd: 'openBoard', args: { board: board.id } })
      return { board: board.id, diagram: content.diagrams[0].id, revision: content.diagrams[0].revision }
    }, BOARD)
    await page.evaluate(async (ids) => {
      const morgan = (globalThis as unknown as { __morgan: any }).__morgan
      const work = morgan.startWork('Claude Code', ids.board)
      await morgan.asAgent('Claude Code', { cmd: 'diagramApply', args: {
        diagram: ids.diagram, revision: ids.revision,
        batch: [{ op: 'member_add', tipo: 'etapa', texto: 'Avisar a logística' }],
      } })
      morgan.endWork(work.id)
      // The person edits the member afterwards.
      const content = await morgan.request({ cmd: 'openBoard', args: { board: ids.board } })
      const added = content.notes.find((note: { text: string }) => note.text === 'Avisar a logística')
      await morgan.request({ cmd: 'updateNote', args: { note: added.id, patch: { text: 'Avisar a logística às 9h' } } })
    }, ids)

    const notice = page.getByRole('status')
    await expect(member(page, 'Avisar a logística às 9h')).toHaveCount(1)
    await notice.getByRole('button', { name: 'Desfazer' }).click()
    await expect(notice).toContainText('Algumas notas foram editadas depois')
    await expect(member(page, 'Avisar a logística às 9h')).toHaveCount(1)
    await notice.getByRole('button', { name: 'Reverter mesmo assim' }).click()
    await expect(member(page, 'Avisar a logística às 9h')).toHaveCount(0)
  })

  // Rule 7: Delete on a member asks first; Cancelar keeps it. Excluir removes it with its typed line, and Desfazer brings both back.
  test('rule 7: deleting a member asks first, and Desfazer brings it and its connection back', async ({ page }) => {
    await openBoard(page)
    const first = member(page, FIRST)
    await first.click()
    await page.keyboard.press('Delete')
    const ask = page.getByRole('dialog', { name: 'Excluir membro' })
    await expect(ask).toBeVisible()
    await ask.getByRole('button', { name: 'Cancelar' }).click()
    await expect(ask).toHaveCount(0)
    await expect(member(page, FIRST)).toHaveCount(1)

    await first.click()
    await page.keyboard.press('Delete')
    await page.getByRole('dialog', { name: 'Excluir membro' }).getByRole('button', { name: 'Excluir' }).click()
    await expect(member(page, FIRST)).toHaveCount(0)
    await expect(typedLines(page)).toHaveCount(4)

    const notice = page.getByRole('status')
    await expect(notice).toContainText('Membro excluído')
    await notice.getByRole('button', { name: 'Desfazer' }).click()
    await expect(member(page, FIRST)).toHaveCount(1)
    await expect(typedLines(page)).toHaveCount(5)
  })

  // Rule 7: Desfazer for a deleted member is offered for 8 s, then the notice goes.
  test('rule 7: the Desfazer of a deleted member goes away after 8 s', async ({ page }) => {
    await openBoard(page)
    await member(page, FIRST).click()
    await page.keyboard.press('Delete')
    await page.getByRole('dialog', { name: 'Excluir membro' }).getByRole('button', { name: 'Excluir' }).click()
    const notice = page.getByRole('status')
    await expect(notice.getByRole('button', { name: 'Desfazer' })).toBeVisible()
    await expect(notice).toHaveCount(0, { timeout: 9_000 })
  })
})
