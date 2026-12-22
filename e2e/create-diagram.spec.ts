import { expect, test, type Locator, type Page } from '@playwright/test'

/** The sample's summer board: a whiteboard with notes and no diagram. */
const BOARD = 'Lançamento da liquidação de verão'

async function openBoard(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: BOARD, exact: true }).first().click()
  await expect(page.getByRole('button', { name: '+ Note' })).toBeVisible()
}

/** "+ Diagrama": a name, a template, and the frame is on the wall. */
async function createDiagram(page: Page, name: string, template: RegExp): Promise<Locator> {
  await page.getByRole('button', { name: '+ Diagram' }).click()
  const form = page.getByRole('dialog', { name: 'New diagram' })
  await expect(form).toBeVisible()
  await form.getByLabel('Diagram name').fill(name)
  await form.getByRole('button', { name: template }).click()
  await form.getByRole('button', { name: 'Create diagram' }).click()
  const frame = page.getByRole('region', { name: `Diagram ${name}` })
  await expect(frame).toBeVisible()
  return frame
}

/** A double click on the wall inside the frame, `dx` and `dy` from its top left corner. */
async function doubleClickInside(page: Page, frame: Locator, dx: number, dy: number) {
  const box = await frame.boundingBox()
  if (box == null) throw new Error('the frame is not on screen')
  await page.mouse.dblclick(box.x + dx, box.y + dy)
}

const member = (page: Page, text: string): Locator => page.locator('.note.member', { hasText: text })

test.use({ viewport: { width: 1440, height: 900 } })

test.describe('creating a diagram', () => {
  // The first acceptance of the flow: name, template, members by double click, a connection from the keyboard.
  test('a diagram is made from the board, drafted with members, and connected from the keyboard', async ({ page }) => {
    await openBoard(page)
    const frame = await createDiagram(page, 'Atendimento de trocas', /^Architecture/)

    await doubleClickInside(page, frame, 120, 110)
    const types = page.getByRole('dialog', { name: 'Type of the new member' })
    await expect(types).toBeVisible()
    await types.getByRole('button', { name: 'service', exact: true }).click()
    await page.getByRole('textbox', { name: 'Note text' }).fill('API de trocas')
    await page.keyboard.press('Control+Enter')
    await expect(member(page, 'API de trocas')).toHaveCount(1)

    // The most used type is now the default: the next member is drafted at once.
    await doubleClickInside(page, frame, 420, 110)
    await page.getByRole('textbox', { name: 'Note text' }).fill('Banco de trocas')
    await page.keyboard.press('Control+Enter')
    await expect(member(page, 'Banco de trocas')).toHaveCount(1)

    // Select the first member, Enter starts a connection, the arrows and Enter pick the target and the type.
    await member(page, 'API de trocas').click()
    await page.keyboard.press('Enter')
    const panel = page.getByRole('dialog', { name: /Connect/ })
    await expect(panel).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(panel).toContainText(' as')
    await page.keyboard.press('Enter')
    await expect(panel).toHaveCount(0)
    await expect(page.locator('.line.typed')).toHaveCount(1)
    await expect(page.locator('.line-label')).toHaveText('uses')
  })

  // The frame moves by its header; its members move with it, and Undo takes the move back.
  test('the frame moves by its header with its members, and Undo takes the move back', async ({ page }) => {
    await openBoard(page)
    const frame = await createDiagram(page, 'Fluxo de cadastro', /^Flow/)
    await doubleClickInside(page, frame, 120, 110)
    await page.getByRole('dialog', { name: 'Type of the new member' }).getByRole('button', { name: 'step', exact: true }).click()
    await page.getByRole('textbox', { name: 'Note text' }).fill('Pedido recebido')
    await page.keyboard.press('Control+Enter')
    await expect(member(page, 'Pedido recebido')).toHaveCount(1)

    const before = await frame.boundingBox()
    const step = await member(page, 'Pedido recebido').boundingBox()
    if (before == null || step == null) throw new Error('the frame or its member is not on screen')

    const title = await frame.locator('.frame-head h2').boundingBox()
    if (title == null) throw new Error('the header is not on screen')
    const from = { x: title.x + title.width / 2, y: title.y + title.height / 2 }
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 150, from.y + 40, { steps: 12 })
    await page.mouse.up()

    const moved = await frame.boundingBox()
    const stepMoved = await member(page, 'Pedido recebido').boundingBox()
    expect(moved?.x).toBeCloseTo(before.x + 150, 0)
    expect(moved?.y).toBeCloseTo(before.y + 40, 0)
    expect(stepMoved?.x).toBeCloseTo(step.x + 150, 0)
    expect(stepMoved?.y).toBeCloseTo(step.y + 40, 0)

    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await frame.boundingBox())?.x).toBeCloseTo(before.x, 0)
    await expect.poll(async () => (await frame.boundingBox())?.y).toBeCloseTo(before.y, 0)
  })

  // Blank starts with no types: the first member asks for one, and "+ Novo tipo" in Notation makes it.
  test('a blank diagram gets its first type from Notation, then takes members', async ({ page }) => {
    await openBoard(page)
    const frame = await createDiagram(page, 'Desenho livre', /^Blank/)
    await doubleClickInside(page, frame, 120, 110)
    const types = page.getByRole('dialog', { name: 'Type of the new member' })
    await expect(types).toContainText('No types yet')

    await frame.getByRole('button', { name: 'Notation' }).click()
    const notation = page.getByRole('complementary', { name: 'Notation' })
    await notation.getByRole('button', { name: '+ New type' }).click()
    const name = notation.getByLabel('Type name')
    await name.fill('Serviço')
    await name.press('Enter')
    await notation.getByRole('button', { name: 'Close' }).click()

    await doubleClickInside(page, frame, 120, 110)
    await page.getByRole('dialog', { name: 'Type of the new member' }).getByRole('button', { name: 'Serviço', exact: true }).click()
    await page.getByRole('textbox', { name: 'Note text' }).fill('Primeiro membro')
    await page.keyboard.press('Control+Enter')
    await expect(member(page, 'Primeiro membro')).toHaveCount(1)
    await expect(member(page, 'Primeiro membro').locator('.member-name')).toHaveText('Serviço')
  })
})
