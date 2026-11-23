import { test, expect } from '@playwright/test'

// With MORGAN_AGENT_PROVIDER=fake (set in playwright.config.ts) a real run needs no network: the
// workspace sends a prompt, streams the reply, stops it, and queues a follow-up.
test('send, stream, queue a follow-up, and stop', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('toolbar')).toBeVisible()
  await page.getByRole('button', { name: 'Agent session' }).click()
  const ids = () => page.locator('.node--session').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-session-id') ?? ''))
  const known = await ids()
  await page.locator('.board').click({ position: { x: 700, y: 420 } })
  // The board is shared with other specs: find the session this test just created.
  await expect.poll(async () => (await ids()).length).toBe(known.length + 1)
  const orbId = (await ids()).find((id) => !known.includes(id))
  const orb = page.locator(`.node--session[data-session-id="${orbId}"]`)
  await expect(orb).toHaveAttribute('aria-label', 'New session, Ready')
  await orb.click()

  const workspace = page.locator('.agent-workspace')
  const input = workspace.getByRole('textbox')
  const transcript = workspace.getByRole('log', { name: 'Transcript' })

  // A short run completes.
  await input.fill('which mugs are low?')
  await input.press('Control+Enter')
  await expect(transcript).toContainText('You said: which mugs are low?', { timeout: 10_000 })
  await expect(orb).toHaveAttribute('aria-label', 'New session, Ready', { timeout: 10_000 })

  // A long run streams; a second message is queued behind it; Stop ends the run and cancels the queue.
  await input.fill('slow: review every product page')
  await input.press('Control+Enter')
  await expect(transcript).toContainText('Still working on it.', { timeout: 10_000 })
  await expect(orb).toHaveAttribute('aria-label', 'New session, Running')
  await input.fill('then price the aprons')
  await input.press('Control+Enter')
  await expect(transcript.getByText('Queued')).toBeVisible()
  await workspace.getByRole('button', { name: 'Stop' }).click()
  await expect(transcript.getByText('Cancelled')).toBeVisible()
  await expect(orb).toHaveAttribute('aria-label', 'New session, Stopped', { timeout: 10_000 })
})

/** Places a new session on a fresh empty board and opens its workspace. */
async function openNewSession(page: import('@playwright/test').Page, x: number, y: number) {
  await page.goto('/')
  // Other specs leave nodes on the shared board; start from an empty one so the click lands on the canvas.
  const reset = await page.request.post('/__morgan_dev/reset', { headers: { Origin: new URL(page.url()).origin }, data: { fixture: 'empty' } })
  expect(reset.ok()).toBe(true)
  await page.reload()
  await expect(page.getByRole('toolbar')).toBeVisible()
  const ids = () => page.locator('.node--session').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-session-id') ?? ''))
  const known = await ids()
  await page.getByRole('button', { name: 'Agent session' }).click()
  await page.locator('.board').click({ position: { x, y } })
  await expect.poll(async () => (await ids()).length).toBe(known.length + 1)
  const id = (await ids()).find((sessionId) => !known.includes(sessionId))
  const orb = page.locator(`.node--session[data-session-id="${id}"]`)
  await orb.click()
  const workspace = page.locator('.agent-workspace')
  return { orb, workspace, input: workspace.getByRole('textbox'), transcript: workspace.getByRole('log', { name: 'Transcript' }) }
}

test('offline, signed out and a dropped stream keep the message and offer Retry', async ({ page }) => {
  const { workspace, input, transcript } = await openNewSession(page, 520, 520)

  await input.fill('offline: check stock for the mugs')
  await input.press('Control+Enter')
  const alert = workspace.getByRole('alert')
  await expect(alert).toContainText('Could not reach OpenAI.')
  await expect(alert).toContainText('Check your connection, then retry.')
  await expect(transcript).toContainText('offline: check stock for the mugs')
  await alert.getByRole('button', { name: 'Retry' }).click()
  await expect(transcript).toContainText('Picking up where we left off.', { timeout: 10_000 })
  await expect(workspace.getByRole('alert')).toHaveCount(0)

  await input.fill('signedout: price the aprons')
  await input.press('Control+Enter')
  await expect(alert).toContainText('Sign in to ChatGPT again to continue.')
  await expect(transcript).toContainText('signedout: price the aprons')
  // Signing in happens in Settings, where the connection's own sign-in control lives.
  await alert.getByRole('button', { name: 'Open Settings' }).click()
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0)
  await expect(workspace).toBeVisible()

  await input.fill('drop: draft the napkin copy')
  await input.press('Control+Enter')
  await expect(alert).toContainText('ended before completion', { timeout: 10_000 })
  await expect(alert.getByRole('button', { name: 'Retry' })).toBeVisible()
})

test('a long reply wraps inside the panel and a tool call shows its outcome', async ({ page }) => {
  const { workspace, input, transcript, orb } = await openNewSession(page, 560, 300)
  await input.fill('long: describe the spring catalogue')
  await input.press('Control+Enter')
  await expect(orb).toHaveAttribute('aria-label', 'New session, Ready', { timeout: 20_000 })
  // Nothing in the transcript is wider than the transcript.
  const overflow = await transcript.evaluate((log) => log.scrollWidth - log.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)

  await input.fill('tool: check stock')
  await input.press('Control+Enter')
  await expect(transcript).toContainText('The echo tool answered. Done.', { timeout: 10_000 })
  await expect(workspace.locator('.agent-tool')).toContainText('echo')
  // A call that succeeded reads in the past tense and carries no status label.
  await expect(workspace.locator('.agent-tool')).toHaveAttribute('data-status', 'done')
  await expect(workspace.locator('.agent-tool [data-outcome]')).toHaveCount(0)
  await expect(transcript).toContainText('Checking the board with the echo tool.')
})

test('focus order, names and the activity tabs from the keyboard', async ({ page }) => {
  const { workspace } = await openNewSession(page, 1000, 430)
  await expect(workspace.getByRole('heading', { name: 'New session' })).toBeFocused()
  const order: string[] = []
  for (let n = 0; n < 3; n++) {
    await page.keyboard.press('Tab')
    order.push(await page.evaluate(() => {
      const el = document.activeElement as HTMLElement
      return `${el.getAttribute('role') ?? el.tagName.toLowerCase()}:${el.getAttribute('aria-label') ?? el.textContent?.trim() ?? ''}`
    }))
  }
  // Collapse, the Activity toggle, the message box (Send is off while the box is empty). The
  // Activity pane starts closed, so its tabs are not in the order yet.
  expect(order).toEqual(['button:Collapse session', 'button:Activity sidebar', 'textarea:'])
  // Opened, the selected tab and its panel follow the message box.
  await workspace.getByRole('button', { name: 'Activity sidebar' }).click()
  await page.keyboard.press('Tab')
  await expect(workspace.getByRole('textbox')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(workspace.getByRole('tab', { name: 'Changes' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(workspace.getByRole('tabpanel')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('ArrowRight')
  await expect(workspace.getByRole('tab', { name: 'Context' })).toBeFocused()
  await expect(workspace.getByRole('tab', { name: 'Context' })).toHaveAttribute('aria-selected', 'true')
  await expect(workspace.getByRole('tabpanel')).toContainText('No context attached')
  await page.keyboard.press('ArrowLeft')
  await expect(workspace.getByRole('tab', { name: 'Changes' })).toBeFocused()

  await expect(workspace).toMatchAriaSnapshot(`
    - region "New session":
      - heading "New session" [level=1]
      - status: Ready
      - button "Collapse session"
      - button "Activity sidebar" [expanded]
      - region "Conversation":
        - log "Transcript"
        - textbox "Message New session"
        - button "Send message" [disabled]
      - complementary "Activity":
        - tablist "Activity views":
          - tab "Changes" [selected]
          - tab "Context"
        - tabpanel "Changes"
  `)
})

test('with reduced motion, nothing animates while a run streams', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { input, transcript, orb } = await openNewSession(page, 640, 180)
  await input.fill('slow: review every product page')
  await input.press('Control+Enter')
  await expect(transcript).toContainText('Still working on it.', { timeout: 10_000 })
  await expect(orb).toHaveAttribute('aria-label', 'New session, Running')
  // No CSS animation or transition runs (the caret, the pending line, the panel entrance).
  const running = await page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === 'running').map((animation) => (animation as CSSAnimation).animationName ?? 'transition'))
  expect(running).toEqual([])
  // The orb draws one still frame: two looks a moment apart are the same picture. The WebGL scene
  // must be live, or the comparison would pass on a blank canvas.
  await expect(orb.locator('.agent-orb')).toHaveAttribute('data-gl', 'true')
  const canvas = orb.locator('canvas')
  const first = await canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL())
  await page.waitForTimeout(500)
  const second = await canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL())
  expect(second).toBe(first)
  await page.getByRole('button', { name: 'Stop run' }).click()
})

test('a budget or usage limit pauses the session, keeps what waits, and Continue goes on', async ({ page }) => {
  const { workspace, input, transcript, orb } = await openNewSession(page, 600, 360)

  await input.fill('budget: check every product card')
  await input.press('Control+Enter')
  const alert = workspace.getByRole('alert')
  await expect(alert).toContainText('reached its budget', { timeout: 10_000 })
  await expect(orb).toHaveAttribute('aria-label', 'New session, Paused')
  await expect(workspace.locator('.agent-session-tokens')).toContainText('24M tokens')
  await alert.getByRole('button', { name: 'Continue' }).click()
  await expect(transcript).toContainText('Picking up where we left off.', { timeout: 10_000 })
  await expect(orb).toHaveAttribute('aria-label', 'New session, Ready', { timeout: 10_000 })

  // A usage limit pauses too: Manage usage comes first, the draft stays, and nothing retries by itself.
  await input.fill('fail: price the aprons')
  await input.press('Control+Enter')
  await expect(alert).toContainText('usage limit')
  await expect(orb).toHaveAttribute('aria-label', 'New session, Paused')
  await expect(alert.getByRole('button', { name: 'Retry' })).toHaveCount(0)
  await input.fill('then the napkins')
  await expect(alert.getByRole('button', { name: 'Continue' })).toBeVisible()
  await expect(input).toHaveValue('then the napkins')
})
