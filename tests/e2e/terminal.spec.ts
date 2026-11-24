// A terminal on the board (#183, #184, #185, #186) in a real browser: xterm.js over the dev bridge's
// stream, against a real PTY running the shell. Output is read from xterm.js's screen (a dev-build
// hook), because a canvas has no text to read.
import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const folder = mkdtempSync(join(tmpdir(), 'morgan-terminal-'))
const screen = (page: Page) => page.evaluate(() => (document.querySelector('.node__terminal-surface') as (Element & { morganScreenText?: string }) | null)?.morganScreenText ?? '')
const showing = (page: Page, text: string | RegExp) => expect.poll(() => screen(page), { timeout: 15_000 }).toMatch(text instanceof RegExp ? text : new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))

type Request = Parameters<Parameters<typeof test>[2]>[0]['request']

/** Places a terminal through the board's own menu and dialog; returns its row id. */
async function openTerminal(page: Page, request: Request, baseURL: string): Promise<string> {
  const reset = await request.post('/__morgan_dev/reset', { headers: { Origin: baseURL }, data: { fixture: 'empty' } })
  expect(reset.ok()).toBeTruthy()
  await page.goto('/')
  await expect(page.getByRole('main', { name: 'Empty board' })).toBeVisible()
  await page.mouse.click(140, 90, { button: 'right' })
  await page.getByRole('menuitem', { name: 'New terminal' }).click()
  await page.getByLabel('Folder').fill(folder)
  const created = page.waitForResponse((response) => response.url().endsWith('/commands/create_terminal'))
  await page.keyboard.press('Enter')
  const { id } = (await (await created).json()) as { id: string }
  await expect(page.getByRole('article', { name: 'Terminal' })).toBeVisible()
  await showing(page, /[$#%]\s*$/m)
  return id
}

async function type(page: Page, line: string) {
  await page.keyboard.type(line)
  await page.keyboard.press('Enter')
}

test('a terminal runs the shell: keys, paste, a full-screen program, zoom that leaves the grid alone, leave and come back', async ({ page, request, baseURL }) => {
  test.setTimeout(120_000)
  await openTerminal(page, request, baseURL!)
  const node = page.getByRole('article', { name: 'Terminal' })

  // A click enters it: the node shows the entered state, and every key goes to the shell.
  await node.locator('.node__terminal-screen').click()
  await expect(node).toHaveAttribute('data-entered', 'true')
  await type(page, 'echo hello-from-the-view')
  await showing(page, /^hello-from-the-view$/m)

  // Shift+Enter sends ESC CR (`^[` for cat -v), a multi-line paste arrives whole.
  await type(page, 'cat -v')
  await page.keyboard.press('Shift+Enter')
  await showing(page, '^[')
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.setData('text/plain', 'pasted-one\npasted-two\n')
    document.querySelector('.xterm-helper-textarea')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await showing(page, 'pasted-two')
  await page.keyboard.press('Control+d')

  // A full-screen program takes the alternate screen and gives the shell back.
  await type(page, "printf '\\033[?1049h\\033[2J\\033[HALTERNATE-%s' PROGRAM; sleep 2; printf '\\033[?1049l'")
  await showing(page, 'ALTERNATE-PROGRAM')
  await expect.poll(() => screen(page), { timeout: 15_000 }).not.toContain('ALTERNATE-PROGRAM')
  await showing(page, 'pasted-two')

  // The grid is the shell's `stty size`; zooming changes the font, never the grid.
  await type(page, 'stty size')
  await showing(page, /^\d+ \d+$/m)
  const grid = async () => (await screen(page)).match(/^(\d+ \d+)$/gm)?.at(-1)
  const before = await grid()
  await page.keyboard.press('Control+Escape')
  await expect(node).not.toHaveAttribute('data-entered', 'true')
  await page.mouse.move(700, 500)
  await page.mouse.wheel(0, -300) // plain wheel pans; zoom needs Ctrl
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -200)
  await page.keyboard.up('Control')
  await page.waitForTimeout(600)
  await node.locator('.node__terminal-screen').click()
  await type(page, 'stty size')
  await expect.poll(async () => (await screen(page)).match(/^(\d+ \d+)$/gm)?.length ?? 0, { timeout: 15_000 }).toBeGreaterThan(1)
  expect(await grid()).toBe(before)
})

test('resizing the node resizes the shell', async ({ page, request, baseURL }) => {
  test.setTimeout(60_000)
  await openTerminal(page, request, baseURL!)
  const node = page.getByRole('article', { name: 'Terminal' })
  await node.locator('.node__terminal-screen').click()
  await type(page, 'stty size')
  await showing(page, /^\d+ \d+$/m)
  const size = async () => (await screen(page)).match(/^(\d+) (\d+)$/gm)?.at(-1)?.split(' ').map(Number) ?? []
  const [rows, cols] = await size()
  await page.keyboard.press('Control+Escape')
  // Select by the header, then drag the bottom-right corner handle.
  await node.locator('.node__terminal-header').click()
  const box = (await node.boundingBox())!
  await page.mouse.move(box.x + box.width, box.y + box.height)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width + 80, box.y + box.height + 48, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(500)
  await node.locator('.node__terminal-screen').click()
  await type(page, 'stty size')
  await expect.poll(async () => (await size()).join(' '), { timeout: 15_000 }).not.toBe(`${rows} ${cols}`)
  const [rowsAfter, colsAfter] = await size()
  expect(colsAfter).toBeGreaterThan(cols)
  expect(rowsAfter).toBeGreaterThan(rows)
})

test('the process keeps running while the view is gone, and the view comes back from the core', async ({ page, request, baseURL }) => {
  test.setTimeout(120_000)
  const id = await openTerminal(page, request, baseURL!)
  const node = page.getByRole('article', { name: 'Terminal' })
  await node.locator('.node__terminal-screen').click()
  await type(page, 'echo before-the-view-left')
  await showing(page, 'before-the-view-left')
  await page.keyboard.press('Control+Escape')

  // Zoom out below 50%: the overlay unmounts the view; the shell stays.
  await page.keyboard.down('Control')
  for (let step = 0; step < 6; step++) await page.mouse.wheel(0, 300)
  await page.keyboard.up('Control')
  await expect(node).toHaveCount(0, { timeout: 10_000 })
  const info = await request.post('/__morgan_dev/commands/terminal_info', { headers: { Origin: baseURL! }, data: { terminalId: id } })
  expect((await info.json()).state).toBe('running')
  await request.post('/__morgan_dev/commands/terminal_input', { headers: { Origin: baseURL! }, data: { terminalId: id, data: 'echo typed-while-away\r', binary: false } })

  // Zoom back in: the snapshot redraws the screen, including what happened while away.
  await page.keyboard.down('Control')
  for (let step = 0; step < 6; step++) await page.mouse.wheel(0, -300)
  await page.keyboard.up('Control')
  await expect(page.getByRole('article', { name: 'Terminal' })).toBeVisible({ timeout: 10_000 })
  await showing(page, 'typed-while-away')
  await showing(page, 'before-the-view-left')
})

test('an exited shell keeps its screen and restarts; removing a busy terminal asks, stops it, and Undo brings it back exited (#186)', async ({ page, request, baseURL }) => {
  test.setTimeout(120_000)
  const id = await openTerminal(page, request, baseURL!)
  const node = page.getByRole('article', { name: 'Terminal' })
  await node.locator('.node__terminal-screen').click()
  await type(page, 'echo last-words; exit 3')
  await expect(node.getByText('Exited (code 3)')).toBeVisible({ timeout: 15_000 })
  await expect(node).toHaveAttribute('data-ended', 'true')
  await showing(page, 'last-words')

  // Restart: a new shell in the same folder, whose screen replaces the old one.
  await node.getByRole('button', { name: 'Restart' }).click()
  await expect(node).not.toHaveAttribute('data-ended', 'true')
  await expect.poll(() => screen(page), { timeout: 15_000 }).not.toContain('last-words')
  await node.locator('.node__terminal-screen').click()
  await type(page, 'sleep 300')
  await expect.poll(async () => {
    const busy = await request.post('/__morgan_dev/commands/terminal_programs', { headers: { Origin: baseURL! }, data: { terminalIds: [id] } })
    return ((await busy.json()) as Array<{ program: string }>).map((terminal) => terminal.program)
  }, { timeout: 15_000 }).toEqual(['sleep'])
  await page.keyboard.press('Control+Escape')

  // Delete asks first while a program runs; Cancel keeps it running.
  await node.locator('.node__terminal-header').click()
  await page.keyboard.press('Delete')
  await expect(page.getByRole('dialog', { name: 'Stop sleep and remove the terminal?' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(node).toBeVisible()
  await node.locator('.node__terminal-header').click()
  await page.keyboard.press('Delete')
  await page.getByRole('button', { name: 'Stop and remove' }).click()
  await expect(page.getByRole('article', { name: 'Terminal' })).toHaveCount(0)
  await expect.poll(async () => {
    const info = await request.post('/__morgan_dev/commands/terminal_info', { headers: { Origin: baseURL! }, data: { terminalId: id } })
    return ((await info.json()) as { state: string }).state
  }, { timeout: 15_000 }).toBe('exited')

  // Undo: the node comes back exited, with Restart; the program does not.
  await page.getByRole('button', { name: 'Undo' }).click()
  const back = page.getByRole('article', { name: 'Terminal' })
  await expect(back.getByRole('button', { name: 'Restart' })).toBeVisible({ timeout: 15_000 })
  await showing(page, 'sleep 300')
})

test('each terminal sits where it was placed, not stacked under the one before (#187)', async ({ page, request, baseURL }) => {
  test.setTimeout(60_000)
  await openTerminal(page, request, baseURL!)
  await page.keyboard.press('Escape')
  // A second one to the right, at the same height: it must not be pushed below the first.
  await page.mouse.click(900, 90, { button: 'right' })
  await page.getByRole('menuitem', { name: 'New terminal' }).click()
  await page.getByLabel('Folder').fill(folder)
  await page.keyboard.press('Enter')
  const nodes = page.getByRole('article', { name: 'Terminal' })
  await expect(nodes).toHaveCount(2)
  const [first, second] = [(await nodes.nth(0).boundingBox())!, (await nodes.nth(1).boundingBox())!]
  expect(Math.abs(second.y - first.y)).toBeLessThan(2)
  expect(second.x).toBeGreaterThan(first.x + first.width)
})

test('at any zoom the screen fills the node, and a click reaches the cell under the pointer (#187)', async ({ page, request, baseURL }) => {
  test.setTimeout(120_000)
  await openTerminal(page, request, baseURL!)
  const node = page.getByRole('article', { name: 'Terminal' })
  await page.keyboard.press('Escape')
  // Zoom out until xterm.js's whole-pixel cells no longer add up to the node: the fit scales the rest.
  const transform = () => page.evaluate(() => (document.querySelector('.node__terminal-surface .xterm') as HTMLElement | null)?.style.transform ?? '')
  await page.mouse.move(1000, 600)
  for (let step = 0; step < 12 && !(await transform()); step++) {
    await page.keyboard.down('Control')
    await page.mouse.wheel(0, 12)
    await page.keyboard.up('Control')
    await page.waitForTimeout(500)
  }
  expect(await transform()).toMatch(/^scale\(/)
  const edges = await page.evaluate(() => {
    const host = document.querySelector('.node__terminal-surface')!.getBoundingClientRect()
    const drawn = document.querySelector('.node__terminal-surface .xterm-screen')!.getBoundingClientRect()
    return { right: host.right - drawn.right, bottom: host.bottom - drawn.bottom }
  })
  // Neither spills over nor leaves more than the grid's own slack.
  expect(edges.right).toBeGreaterThan(-1)
  expect(edges.bottom).toBeGreaterThan(-1)

  // Mouse reporting on, then a click on column 70, row 10: the shell reads the cell xterm.js reports.
  await node.locator('.node__terminal-screen').click()
  await type(page, 'stty size')
  await showing(page, /^\d+ \d+$/m)
  const [rows, cols] = (await screen(page)).match(/^(\d+) (\d+)$/m)![0].split(' ').map(Number)
  await type(page, "printf '\\033[?1000h'; cat -v")
  await page.waitForTimeout(500)
  const box = await page.evaluate(() => {
    const drawn = document.querySelector('.node__terminal-surface .xterm-screen')!.getBoundingClientRect()
    return { x: drawn.x, y: drawn.y, w: drawn.width, h: drawn.height }
  })
  const [col, row] = [70, 10]
  await page.mouse.click(box.x + (col - 0.5) * (box.w / cols), box.y + (row - 0.5) * (box.h / rows))
  await page.keyboard.press('Enter')
  await showing(page, `[M ${String.fromCharCode(32 + col)}${String.fromCharCode(32 + row)}`)
  await page.keyboard.press('Control+c')
  await type(page, "printf '\\033[?1000l'")
})
