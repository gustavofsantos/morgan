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

async function mcpCreatePostit(text: string) {
  const child = spawn('target/debug/morgan', ['mcp'], {
    env: { ...process.env, MORGAN_DATA_DIR: join(runDir, 'data'), MORGAN_TELEMETRY_DIR: join(runDir, 'telemetry') },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`)
  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name: 'morgan-e2e', version: '1' }, capabilities: {} } })
    const init = JSON.parse((await lines.next()).value!)
    if (init.error) throw new Error(JSON.stringify(init))
    send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'postit.create', arguments: { x: 700, y: 400, text } } })
    const result = JSON.parse((await lines.next()).value!)
    if (result.error || result.result?.isError) throw new Error(JSON.stringify(result))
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
  await page.getByRole('textbox', { name: 'Post-it text' }).fill('Persisted note')
  await page.keyboard.press('Escape')
  await page.keyboard.press('d')
  const saved = page.waitForResponse((response) => response.url().endsWith('/commands/save_changes') && response.ok())
  await page.mouse.click(700, 250)
  await expect(page.getByRole('article', { name: 'Untitled document' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Post-it: Persisted note' })).toBeVisible()
  // A successful save response means the core committed the changes to SQLite.
  await saved
  await page.reload()
  await expect(page.getByRole('article', { name: 'Post-it: Persisted note' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Untitled document' })).toBeVisible()
  await mcpCreatePostit('From MCP')
  await expect(page.getByRole('article', { name: 'Post-it: From MCP' })).toBeVisible({ timeout: 5000 })
})

test('fixtures reset the board and reject requests from other origins', async ({ page, request, baseURL }) => {
  const denied = await request.post('/__morgan_dev/reset', { headers: { Origin: 'http://example.com' }, data: { fixture: 'small' } })
  expect(denied.status()).toBe(403)
  const reset = await request.post('/__morgan_dev/reset', { headers: { Origin: baseURL! }, data: { fixture: 'small' } })
  expect(reset.ok()).toBeTruthy()
  await page.goto('/')
  await expect(page.getByRole('main', { name: 'Sample board' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Post-it: Drag me' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Getting started' })).toBeVisible()
})

test('a doc is edited in the live editor, split into blocks, and persists across reload', async ({ page, request, baseURL }) => {
  const reset = await request.post('/__morgan_dev/reset', { headers: { Origin: baseURL! }, data: { fixture: 'empty' } })
  expect(reset.ok()).toBeTruthy()
  await page.goto('/')
  await expect(page.getByRole('main', { name: 'Empty board' })).toBeVisible()
  await page.keyboard.press('d')
  await page.mouse.click(300, 200)
  const doc = page.getByRole('article', { name: 'Untitled document' })
  await doc.getByRole('button', { name: 'Expand document' }).click()
  const editor = page.getByRole('textbox', { name: 'Document body' })
  await editor.click()
  // Zoom the canvas away from 100% so click-to-cursor placement is checked under the CSS transform.
  await page.mouse.move(600, 400)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -200)
  await page.keyboard.up('Control')
  await expect(page.getByRole('status', { name: 'Zoom' })).not.toHaveText('100%')
  await editor.click()
  await page.keyboard.type('# Plan')
  await page.keyboard.press('Enter')
  await page.keyboard.type('First thought')
  await page.keyboard.press('Enter')
  await page.keyboard.type('- bullet one!')
  // Saves are throttled (100 ms windows): wait past the last window, then for the save to be acknowledged.
  await page.waitForTimeout(400)
  await expect(editor.locator('h1')).toHaveText('Plan')
  await expect(editor.locator('p')).toHaveText('First thought')
  await expect(editor.locator('.pm-li__text')).toHaveText('bullet one!')
  await page.reload()
  const reopened = page.getByRole('article', { name: 'Untitled document' })
  await expect(reopened.getByText('Plan')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Document body' }).locator('.pm-li__text')).toHaveText('bullet one!')
})
