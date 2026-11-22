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
  await input.fill('hello there')
  await input.press('Control+Enter')
  await expect(transcript).toContainText('You said: hello there', { timeout: 10_000 })
  await expect(orb).toHaveAttribute('aria-label', 'New session, Ready', { timeout: 10_000 })

  // A long run streams; a second message is queued behind it; Stop ends the run and cancels the queue.
  await input.fill('slow: take your time')
  await input.press('Control+Enter')
  await expect(transcript).toContainText('Still working on it.', { timeout: 10_000 })
  await expect(orb).toHaveAttribute('aria-label', 'New session, Running')
  await input.fill('and then this')
  await input.press('Control+Enter')
  await expect(transcript.getByText('Queued')).toBeVisible()
  await workspace.getByRole('button', { name: 'Stop' }).click()
  await expect(transcript.getByText('Cancelled')).toBeVisible()
  await expect(orb).toHaveAttribute('aria-label', 'New session, Stopped', { timeout: 10_000 })
})
