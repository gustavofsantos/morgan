import { test, expect } from '@playwright/test'

// A scripted run through the dev bridge streams to the orb at once, and a reloaded page replays the
// stored session and joins the run that is still going.
test('the orb follows a run live, and a reload joins the run in progress', async ({ page }) => {
  await page.goto('/')
  // Other specs leave session nodes on the shared board; this one expects exactly its own.
  const reset = await page.request.post('/__morgan_dev/reset', { headers: { Origin: new URL(page.url()).origin }, data: { fixture: 'empty' } })
  expect(reset.ok()).toBe(true)
  await page.reload()
  await expect(page.getByRole('toolbar')).toBeVisible()
  await page.getByRole('button', { name: 'Agent session' }).click()
  await page.locator('.board').click({ position: { x: 900, y: 120 } })
  const orb = page.locator('.node--session')
  await expect(orb).toHaveAttribute('aria-label', 'New session, Ready')
  const sessionId = await orb.getAttribute('data-session-id')

  const start = await page.request.post(`/__morgan_dev/sessions/${sessionId}/scripted-run`, {
    headers: { Origin: new URL(page.url()).origin },
    data: { text: 'x'.repeat(160), chunk_chars: 2, delay_ms: 40 },
  })
  expect(start.status()).toBe(202)
  // Well inside the summary poll's one-second period: the stream, not the poll, says so.
  await expect(orb).toHaveAttribute('aria-label', 'New session, Running', { timeout: 500 })

  await page.reload()
  await expect(orb).toHaveAttribute('aria-label', 'New session, Running', { timeout: 500 })
  await expect(orb).toHaveAttribute('aria-label', 'New session, Ready', { timeout: 15_000 })
})
