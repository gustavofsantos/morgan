import { test, expect } from '@playwright/test'
import { spawn } from 'node:child_process'
import { cp, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const runDir = process.env.MORGAN_E2E_DIR!

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) {
    const output = info.outputPath()
    await mkdir(output, { recursive: true })
    await cp(join(runDir, 'telemetry'), join(output, 'telemetry'), { recursive: true, force: true }).catch(() => {})
    console.error(`Failure artifacts: ${output}`)
  }
})

async function mcpCall(name: string, args: object) {
  const child = spawn('target/debug/morgan', ['mcp'], {
    env: { ...process.env, MORGAN_DATA_DIR: join(runDir, 'data'), MORGAN_CONFIG: join(runDir, 'data', 'config.toml'), MORGAN_TELEMETRY_DIR: join(runDir, 'telemetry') },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`)
  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name: 'morgan-e2e', version: '1' }, capabilities: {} } })
    const init = JSON.parse((await lines.next()).value!)
    if (init.error) throw new Error(JSON.stringify(init))
    send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } })
    const result = JSON.parse((await lines.next()).value!)
    if (result.error || result.result?.isError) throw new Error(JSON.stringify(result))
    return result.result.structuredContent
  } finally {
    child.stdin.end()
    await new Promise<void>((resolve) => child.once('exit', () => resolve()))
  }
}

test('edits persist across reload and MCP writes reach the open board', async ({ page, request, baseURL }) => {
  const reset = await request.post('/__morgan_dev/reset', { headers: { Origin: baseURL! }, data: { fixture: 'empty' } })
  expect(reset.ok()).toBeTruthy()
  await page.goto('/')
  await expect(page.getByRole('main', { name: 'Empty board' })).toBeVisible()
  await page.keyboard.press('n')
  await page.mouse.click(350, 250)
  await expect(page.getByRole('article', { name: 'Empty post-it' })).toBeVisible()
  await page.getByRole('textbox', { name: 'Post-it text' }).fill('Photograph the oak boards')
  await page.keyboard.press('Escape')
  await page.keyboard.press('d')
  const saved = page.waitForResponse((response) => response.url().endsWith('/commands/save_changes') && response.ok())
  await page.mouse.click(700, 250)
  await expect(page.getByRole('article', { name: 'Untitled document' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Post-it: Photograph the oak boards' })).toBeVisible()
  // A successful save response means the core committed the changes to SQLite.
  await saved
  await page.reload()
  await expect(page.getByRole('article', { name: 'Post-it: Photograph the oak boards' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Untitled document' })).toBeVisible()
  await mcpCall('postit.create', { x: 700, y: 400, text: 'Gift wrap options' })
  await expect(page.getByRole('article', { name: 'Post-it: Gift wrap options' })).toBeVisible({ timeout: 5000 })
})

test('fixtures reset the board and reject requests from other origins', async ({ page, request, baseURL }) => {
  const denied = await request.post('/__morgan_dev/reset', { headers: { Origin: 'http://example.com' }, data: { fixture: 'small' } })
  expect(denied.status()).toBe(403)
  const reset = await request.post('/__morgan_dev/reset', { headers: { Origin: baseURL! }, data: { fixture: 'small' } })
  expect(reset.ok()).toBeTruthy()
  await page.goto('/')
  await expect(page.getByRole('main', { name: 'Summer sale launch' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Post-it: Photograph the linen range' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Launch checklist' })).toBeVisible()
})

test('a doc is edited in the live editor, split into blocks, and persists across reload', async ({ page, request, baseURL }) => {
  const reset = await request.post('/__morgan_dev/reset', { headers: { Origin: baseURL! }, data: { fixture: 'empty' } })
  expect(reset.ok()).toBeTruthy()
  await page.goto('/')
  await expect(page.getByRole('main', { name: 'Empty board' })).toBeVisible()
  await page.keyboard.press('d')
  await page.mouse.click(300, 200)
  const doc = page.getByRole('article', { name: 'Untitled document' })
  await doc.click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Expand/ }).click()
  const editor = page.getByRole('textbox', { name: 'Document body' })
  await editor.click()
  // Zoom the canvas away from 100% so click-to-cursor placement is checked under the CSS transform.
  await page.mouse.move(600, 400)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -200)
  await page.keyboard.up('Control')
  await expect(page.getByRole('status', { name: 'Zoom' })).not.toHaveText('100%')
  await editor.click()
  await page.keyboard.type('# Launch checklist')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Photos first, then prices')
  await page.keyboard.press('Enter')
  await page.keyboard.type('- linen napkins!')
  // Saves are throttled (100 ms windows): wait past the last window, then for the save to be acknowledged.
  await page.waitForTimeout(400)
  await expect(editor.locator('h1')).toHaveText('Launch checklist')
  await expect(editor.locator('p')).toHaveText('Photos first, then prices')
  await expect(editor.locator('.pm-li__text')).toHaveText('linen napkins!')
  await page.reload()
  const reopened = page.getByRole('article', { name: 'Untitled document' })
  await expect(reopened.getByText('Launch checklist')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Document body' }).locator('.pm-li__text')).toHaveText('linen napkins!')
})

test('focus supports custom blocks, inline formatting, and document comments', async ({ page, request, baseURL }) => {
  const reset = await request.post('/__morgan_dev/reset', { headers: { Origin: baseURL! }, data: { fixture: 'empty' } })
  expect(reset.ok()).toBeTruthy()
  await page.goto('/')
  await expect(page.getByRole('main', { name: 'Empty board' })).toBeVisible()
  await page.keyboard.press('d')
  await page.mouse.click(300, 200)
  const card = page.getByRole('article', { name: 'Untitled document' })
  await card.locator('.node__header').dblclick()
  const focus = page.getByRole('article', { name: 'Untitled, in focus' })
  await expect(focus).toHaveCSS('animation-name', 'focus-enter')
  const revision = focus.getByText(/^Rev [a-f0-9]{7}/)
  const initialRevision = await revision.innerText()
  const editor = focus.getByRole('textbox', { name: 'Document body' })
  await editor.click({ position: { x: 10, y: 9 } })
  await page.keyboard.type('/decision')
  await expect(page.getByRole('option', { name: 'Decision' })).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.type('Price the aprons')
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  await page.keyboard.press('ControlOrMeta+b')
  await expect(editor.locator('strong')).toHaveText('Price the aprons')
  await expect(card.getByText('Price the aprons', { exact: true })).toBeVisible()
  await expect(focus.getByText('3 words', { exact: true })).toBeVisible()
  await expect(revision).not.toHaveText(initialRevision)
  await focus.getByRole('button', { name: 'Comments · 0' }).click()
  await focus.getByRole('button', { name: 'Comment on the whole document' }).click()
  await focus.getByRole('textbox', { name: 'Comment' }).fill('Check the price with Priya')
  const board = await mcpCall('board.read', {})
  const docId = board.nodes[0].content_id
  await focus.getByRole('button', { name: 'Post comment' }).click()
  await expect(focus.getByText('Check the price with Priya')).toBeVisible()
  await expect.poll(async () => (await mcpCall('doc.read', { doc_id: docId })).threads.length).toBe(1)
  await page.reload()
  await page.getByRole('article', { name: 'Untitled document' }).locator('.node__header').dblclick()
  await expect(editor.locator('strong')).toHaveText('Price the aprons')
  await expect(focus.getByRole('button', { name: 'Comments · 1' })).toBeVisible()
})

test('a long document keeps the slash menu inside the focus scroll area', async ({ page, request, baseURL }) => {
  const reset = await request.post('/__morgan_dev/reset', { headers: { Origin: baseURL! }, data: { fixture: 'small' } })
  expect(reset.ok()).toBeTruthy()
  const board = await mcpCall('board.read', {})
  const docId = board.nodes.find((node: { text: string }) => node.text === 'Product descriptions').content_id
  const original = await mcpCall('doc.read', { doc_id: docId })
  await mcpCall('doc.patch', {
    doc_id: docId,
    base_heads: original.heads,
    ops: Array.from({ length: 80 }, (_, index) => ({ op: 'insert', block_type: 'paragraph', text: `Paragraph ${index + 1}` })),
  })
  await page.goto('/')
  await page.getByRole('article', { name: 'Product descriptions', exact: true }).click()
  await page.keyboard.press('Enter')
  const focus = page.getByRole('article', { name: 'Product descriptions, in focus' })
  await expect(focus).toHaveCSS('animation-name', 'none')
  const editor = focus.getByRole('textbox', { name: 'Document body' })
  const block = editor.getByText('Paragraph 40', { exact: true })
  await block.evaluate((element) => element.scrollIntoView({ block: 'end' }))
  await block.hover()
  await expect(block).toHaveCSS('background-color', 'rgb(246, 246, 243)')
  await block.click()
  await expect(block).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/')
  const menu = focus.getByRole('listbox', { name: 'Insert block' })
  await expect(menu).toHaveCSS('animation-name', 'none')
  await expect(menu).toHaveAttribute('data-placement', 'above')
  await expect(menu.getByRole('option', { name: 'Text', exact: true })).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(editor).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(focus).toBeFocused()
  await page.keyboard.press('m')
  await expect(focus.getByText('Click the title or a block, or select text to comment.')).toBeVisible()
  await focus.locator('.focus-panel__title').hover()
  await expect(focus.locator('.focus-panel__title')).toHaveCSS('outline-color', 'rgb(47, 91, 234)')
  await focus.getByRole('button', { name: 'Close focus' }).click()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('article', { name: 'Product descriptions', exact: true }).locator('.node__header').dblclick()
  await expect(focus).toHaveCSS('animation-name', 'none')
})

test('an MCP writer’s cursor appears in the open editor and expires', async ({ page, request, baseURL }) => {
  const reset = await request.post('/__morgan_dev/reset', { headers: { Origin: baseURL! }, data: { fixture: 'small' } })
  expect(reset.ok()).toBeTruthy()
  await page.goto('/')
  const listed = await mcpCall('board.read', {})
  const docId = listed.nodes.find((node: { text: string }) => node.text === 'Product descriptions').content_id
  const doc = await mcpCall('doc.read', { doc_id: docId })
  const card = page.getByRole('article', { name: 'Product descriptions', exact: true })
  await card.locator('.node__header').dblclick()
  await mcpCall('doc.set_presence', {
    doc_id: docId, session_id: 'e2e-writer', writer_name: 'Jun',
    block_id: doc.blocks[0].id, anchor: 0, head: 7,
  })
  const cursor = page.getByLabel('Jun editing')
  await expect(cursor).toBeVisible()
  await expect(cursor).toBeHidden({ timeout: 7000 })
})

test('both editors move the same block and undo keeps an MCP edit and comment', async ({ page, request, baseURL }) => {
  const reset = await request.post('/__morgan_dev/reset', { headers: { Origin: baseURL! }, data: { fixture: 'small' } })
  expect(reset.ok()).toBeTruthy()
  await page.goto('/')
  const board = await mcpCall('board.read', {})
  const docId = board.nodes.find((node: { text: string }) => node.text === 'Product descriptions').content_id
  const original = await mcpCall('doc.read', { doc_id: docId })
  const [heading, paragraph] = original.blocks
  const originalIds = original.blocks.map((block: { id: string }) => block.id)
  const movedIds = [paragraph.id, heading.id, ...originalIds.slice(2)]
  const headingText = `${heading.text} updated`
  await mcpCall('doc.comment', {
    anchor: { document: docId, block: heading.id, quote: 'Product descriptions' },
    body: 'Keep this heading, Maya',
  })
  const card = page.getByRole('article', { name: 'Product descriptions', exact: true })
  await card.click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Expand/ }).click()
  const expanded = card.getByRole('textbox', { name: 'Document body' })
  const ids = (editor: typeof expanded) => editor.locator(':scope > [data-block-id]').evaluateAll(
    (blocks) => blocks.map((block) => block.getAttribute('data-block-id')),
  )
  await expanded.locator('h1').click()
  await page.keyboard.press('Alt+Shift+ArrowDown')
  await expect.poll(() => ids(expanded)).toEqual(movedIds)

  await mcpCall('doc.patch', {
    doc_id: docId,
    base_heads: original.heads,
    ops: [{ op: 'replace_text', block_id: heading.id, start: heading.text.length, end: heading.text.length, text: ' updated' }],
  })
  await expect(expanded.locator('h1')).toContainText(headingText)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => ids(expanded)).toEqual(originalIds)
  await expect(expanded.locator('h1')).toContainText(headingText)
  await expect(expanded.locator('h1').getByRole('button', { name: '1 comments' })).toBeVisible()

  await card.locator('.node__header').dblclick()
  const focused = page.getByRole('article', { name: 'Product descriptions, in focus' }).getByRole('textbox', { name: 'Document body' })
  await focused.locator(`[data-block-id="${paragraph.id}"]`).click()
  await page.keyboard.press('Alt+Shift+ArrowUp')
  await expect.poll(() => ids(focused)).toEqual(movedIds)
  await expect.poll(async () => {
    const stored = await mcpCall('doc.read', { doc_id: docId })
    return stored.blocks.slice(0, 2).map(({ id, text }: { id: string; text: string }) => ({ id, text }))
  }).toEqual([{ id: paragraph.id, text: paragraph.text }, { id: heading.id, text: headingText }])
})
