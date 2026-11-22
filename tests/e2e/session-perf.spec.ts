import { test, expect, type Page } from '@playwright/test'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Session performance, measured in headless Chromium against the fake model (not the desktop
// WebView: treat the numbers as relative, before/after). Run with `MORGAN_PERF=1 pnpm e2e session-perf`;
// results land in `<MORGAN_E2E_DIR>/session-perf.json` and the test log.
test.skip(!process.env.MORGAN_PERF, 'perf measurements run only with MORGAN_PERF=1')
test.setTimeout(180_000)

/** `dropped`: gaps longer than 20 ms (a missed 60 Hz frame); `max`: the longest gap. */
type Frames = { frames: number; median: number; p95: number; max: number; dropped: number }

/** Frame intervals over `ms` while `drive` runs once per frame. */
async function frames(page: Page, ms: number, drive: string): Promise<Frames> {
  return page.evaluate(
    ([ms, drive]) =>
      new Promise<Frames>((resolve) => {
        const step = new Function('t', drive) as (t: number) => void
        const times: number[] = []
        const start = performance.now()
        const tick = (now: number) => {
          times.push(now)
          step(now - start)
          if (now - start < ms) requestAnimationFrame(tick)
          else {
            const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b)
            const at = (q: number) => gaps[Math.min(gaps.length - 1, Math.floor(q * gaps.length))]
            resolve({
              frames: gaps.length,
              median: Math.round(at(0.5) * 10) / 10,
              p95: Math.round(at(0.95) * 10) / 10,
              max: Math.round(gaps[gaps.length - 1] * 10) / 10,
              dropped: gaps.filter((g) => g > 20).length,
            })
          }
        }
        requestAnimationFrame(tick)
      }),
    [ms, drive] as const,
  )
}

async function newSession(page: Page, x: number, y: number) {
  const ids = () => page.locator('.node--session').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-session-id') ?? ''))
  const known = await ids()
  await page.getByRole('button', { name: 'Agent session' }).click()
  await page.locator('.board').click({ position: { x, y } })
  await expect.poll(async () => (await ids()).length).toBe(known.length + 1)
  return (await ids()).find((id) => !known.includes(id)) as string
}

function firstPaints(): number[] {
  const dir = process.env.MORGAN_E2E_DIR ? join(process.env.MORGAN_E2E_DIR, 'telemetry') : null
  if (!dir) return []
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith('.jsonl'))
      .flatMap((name) => readFileSync(join(dir, name), 'utf8').split('\n'))
      .filter((line) => line.includes('ui.session_first_paint'))
      .map((line) => JSON.parse(JSON.parse(line).fields).duration_ms as number)
  } catch {
    return []
  }
}

test('long transcript, streaming and five running orbs', async ({ page }) => {
  const results: Record<string, unknown> = {}
  await page.goto('/')
  await expect(page.getByRole('toolbar')).toBeVisible()
  const origin = new URL(page.url()).origin

  // A 500-item transcript: time to open the workspace, then scroll it end to end.
  const id = await newSession(page, 700, 420)
  const seeded = await page.request.post(`/__morgan_dev/sessions/${id}/seed`, { headers: { Origin: origin }, data: { items: 500 } })
  expect(seeded.status()).toBe(204)
  // The orb subscribed before the seed; a reload joins the session again with all 500 items.
  await page.reload()
  await expect(page.getByRole('toolbar')).toBeVisible()
  const orb = page.locator(`.node--session[data-session-id="${id}"]`)
  const workspace = page.locator('.agent-workspace')
  const transcript = workspace.getByRole('log', { name: 'Transcript' })
  // From the click to the second frame after the 500th item is in the page.
  results.open500Ms = await orb.evaluate((button) => new Promise<number>((resolve) => {
    const start = performance.now()
    ;(button as HTMLElement).click()
    const check = () => {
      const log = document.querySelector('[role="log"][aria-label="Transcript"]')
      if (log?.textContent?.includes('Step 99')) requestAnimationFrame(() => requestAnimationFrame(() => resolve(Math.round(performance.now() - start))))
      else requestAnimationFrame(check)
    }
    check()
  }))
  await expect(transcript).toContainText('Step 99')
  results.scroll500 = await frames(
    page,
    3000,
    `const s = document.querySelector('.agent-transcript'); s.scrollTop = (Math.sin(t / 400) * 0.5 + 0.5) * (s.scrollHeight - s.clientHeight)`,
  )

  // Streaming a long reply at the bottom of the 500 items.
  const input = workspace.getByRole('textbox')
  await input.fill('long: describe the spring catalogue')
  await input.press('Control+Enter')
  await expect(transcript).toContainText('The spring catalogue', { timeout: 10_000 })
  results.stream500 = await frames(page, 2000, '')
  await expect(orb).toHaveAttribute('aria-label', /Ready/, { timeout: 30_000 })
  await workspace.getByRole('button', { name: 'Collapse session' }).click()

  // Five orbs running while the board pans.
  const orbs: string[] = []
  for (let n = 0; n < 5; n++) orbs.push(await newSession(page, 260 + n * 170, 200))
  // Scripted runs long enough (about 20 s) to outlast the measurement.
  for (const orbId of orbs) {
    const run = await page.request.post(`/__morgan_dev/sessions/${orbId}/scripted-run`, {
      headers: { Origin: origin },
      data: { text: 'restocking '.repeat(50), chunk_chars: 1, delay_ms: 50 },
    })
    expect(run.status()).toBe(202)
  }
  for (const orbId of orbs) await expect(page.locator(`.node--session[data-session-id="${orbId}"]`)).toHaveAttribute('aria-label', /Running/)
  await page.mouse.move(700, 600)
  const panning = frames(page, 3000, '')
  for (let step = 0; step < 60; step++) {
    await page.mouse.wheel(step % 20 < 10 ? 12 : -12, step % 20 < 10 ? 8 : -8)
  }
  results.pan5Orbs = await panning
  const zooming = frames(page, 3000, '')
  await page.keyboard.down('Control')
  for (let step = 0; step < 60; step++) await page.mouse.wheel(0, step % 20 < 10 ? -20 : 20)
  await page.keyboard.up('Control')
  results.zoom5Orbs = await zooming
  results.firstPaintMs = firstPaints()

  const text = JSON.stringify(results, null, 2)
  console.log(`session perf\n${text}`)
  if (process.env.MORGAN_E2E_DIR) writeFileSync(join(process.env.MORGAN_E2E_DIR, 'session-perf.json'), text)
})
