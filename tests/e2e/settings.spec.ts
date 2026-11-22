import { test, expect } from '@playwright/test'
import { spawn } from 'node:child_process'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const dataDir = join(process.env.MORGAN_E2E_DIR!, 'data')
// The dev server keeps its settings next to its store, never in the developer's ~/.config.
const config = join(dataDir, 'config.toml')

async function mcpCall(name: string, args: object) {
  const child = spawn('target/debug/morgan', ['mcp'], {
    env: { ...process.env, MORGAN_DATA_DIR: dataDir, MORGAN_CONFIG: config },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`)
  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name: 'morgan-e2e', version: '1' }, capabilities: {} } })
    await lines.next()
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

test('settings open with Ctrl+, and follow the file, whoever edits it', async ({ page, request, baseURL }) => {
  await rm(config, { force: true })
  const reset = await request.post('/__morgan_dev/reset', { headers: { Origin: baseURL! }, data: { fixture: 'empty' } })
  expect(reset.ok()).toBeTruthy()
  await page.goto('/')
  const board = page.getByRole('main', { name: 'Empty board' })
  await expect(board).toBeVisible()
  await expect(board).not.toHaveAttribute('data-grid', 'off')

  // The shortcut works while a text field has the focus.
  await page.keyboard.press('Control+,')
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText(config)).toBeVisible()
  const grid = dialog.getByRole('switch', { name: 'Dot grid' })
  await expect(grid).toBeChecked()

  // A switch is saved at once, into the file people can edit.
  await grid.click()
  await expect(board).toHaveAttribute('data-grid', 'off')
  await expect.poll(() => readFile(config, 'utf8')).toContain('grid = false')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.reload()
  await expect(page.getByRole('main', { name: 'Empty board' })).toHaveAttribute('data-grid', 'off')

  // A hand edit shows up in the open app without a reload.
  await writeFile(config, '# notes from Maya stay\n[canvas]\ngrid = true\n')
  await expect(page.getByRole('main', { name: 'Empty board' })).not.toHaveAttribute('data-grid', 'off', { timeout: 5000 })

  // So does an agent's edit, and it keeps the comment.
  const saved = await mcpCall('settings.update', { canvas_grid: false })
  expect(saved.canvas_grid).toBe(false)
  await expect(page.getByRole('main', { name: 'Empty board' })).toHaveAttribute('data-grid', 'off', { timeout: 5000 })
  expect(await readFile(config, 'utf8')).toContain('# notes from Maya stay')

  // A broken file is reported and never overwritten.
  await writeFile(config, '[canvas\n')
  await page.keyboard.press('Control+,')
  await expect(page.getByRole('alert').filter({ hasText: 'The config file has an error' })).toBeVisible({ timeout: 5000 })
  await expect(page.getByRole('switch', { name: 'Dot grid' })).toBeDisabled()
  expect(await readFile(config, 'utf8')).toBe('[canvas\n')

  // The test server sets MORGAN_DATA_DIR, which beats the file: the field says so and stays read-only.
  await writeFile(config, 'data_dir = "/tmp/morgan-elsewhere"\n')
  await expect(page.getByText(/Set by MORGAN_DATA_DIR/)).toBeVisible({ timeout: 5000 })
  await expect(page.getByRole('textbox', { name: 'Data folder' })).toBeDisabled()
  await expect(page.getByText(/Restart Morgan to open/)).toBeHidden()
})
