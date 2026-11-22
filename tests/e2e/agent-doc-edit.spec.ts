import { test, expect, type Page } from '@playwright/test'

// An agent and a person edit the same document at the same time, in different blocks. The agent is
// the fake model's `edit:` script (crates/morgan/src/app_dev_runs.rs): a real run that calls
// `doc.read`, then `doc.patch` through the shared tool registry, so its writes reach the open editor
// the way a real agent's do (the store, then the app's change poll), and carry the session's name.

const AGENT_EDITS = 8

async function command<T>(page: Page, name: string, args: Record<string, unknown>): Promise<T> {
  const response = await page.request.post(`/__morgan_dev/commands/${name}`, { headers: { Origin: new URL(page.url()).origin }, data: args })
  expect(response.ok(), await response.text()).toBe(true)
  return (await response.json()) as T
}

test('the scripted agent edits one block while the person types in another', async ({ page }) => {
  await page.goto('/')
  const reset = await page.request.post('/__morgan_dev/reset', { headers: { Origin: new URL(page.url()).origin }, data: { fixture: 'small' } })
  expect(reset.ok()).toBe(true)
  await page.reload()
  await expect(page.getByRole('toolbar')).toBeVisible()

  // A session on the board: its title is the writer name the editor shows.
  await page.getByRole('button', { name: 'Agent session' }).click()
  await page.locator('.board').click({ position: { x: 1000, y: 560 } })
  const orb = page.locator('.node--session')
  await expect(orb).toHaveCount(1)
  const sessionId = await orb.getAttribute('data-session-id')
  expect(sessionId).toBeTruthy()

  // Open the document in focus and pick two blocks: the agent's and the person's.
  const docs = await command<{ content_id: string; title: string }[]>(page, 'knowledge', { query: { text: 'Product descriptions', kind: 'doc' } })
  const doc = docs.find((item) => item.title === 'Product descriptions')
  expect(doc).toBeTruthy()
  await page.getByRole('article', { name: 'Product descriptions' }).dblclick()
  const editor = page.locator('.focus-panel .ProseMirror')
  await expect(editor).toBeVisible()
  const agentBlock = editor.locator('[data-block-id]', { hasText: 'Every product line is a block' })
  const personBlock = editor.locator('[data-block-id]', { hasText: 'Draft copy for the linen range' })
  const agentBlockId = await agentBlock.getAttribute('data-block-id')
  expect(agentBlockId).toBeTruthy()
  const original = (await agentBlock.innerText()).trim()

  // The composer's own command starts the run; the person keeps the document in front of them.
  await command(page, 'send_session_message', { sessionId, text: `edit: ${doc!.content_id} ${agentBlockId} ${AGENT_EDITS}` })

  // The agent's block is marked with the session's name while it writes; the person's is not.
  await expect(editor.locator('.pm-agent-block')).toHaveAttribute('data-agent', 'New session', { timeout: 10_000 })
  await expect(editor.locator('.pm-agent-label')).toContainText('New session editing')

  // The person types at the end of their block while the agent's patches land.
  await personBlock.click()
  await page.keyboard.press('End')
  const typed = ' (Maya: linen napkins first)'
  await page.keyboard.type(typed, { delay: 60 })
  await expect(agentBlock).toContainText('(agent 2)')

  // Both edits survive: the agent's appends are in its block, the person's text is in theirs, and no
  // conflict card appears, since nobody changed the same block.
  const agentText = `${original}${Array.from({ length: AGENT_EDITS }, (_, n) => ` (agent ${n + 1})`).join('')}`
  await expect(agentBlock).toHaveText(agentText, { timeout: 15_000 })
  await expect(personBlock).toHaveText(`Draft copy for the linen range${typed}`)
  await expect(page.locator('.conflict-card')).toHaveCount(0)

  // The mark follows the writes, not the run: it leaves about 5 s after the last patch.
  await expect(editor.locator('.pm-agent-block')).toHaveCount(0, { timeout: 10_000 })

  // The run finished (the orb sits behind the focus panel, so it is not mounted: ask the core), and the
  // merged document is what the store holds.
  await expect.poll(async () => (await command<{ state: string }[]>(page, 'session_summaries', { ids: [sessionId] }))[0]?.state, { timeout: 10_000 }).not.toBe('running')
  await page.reload()
  await page.getByRole('article', { name: 'Product descriptions' }).dblclick()
  const reopened = page.locator('.focus-panel .ProseMirror')
  await expect(reopened.locator('[data-block-id]', { hasText: 'Every product line is a block' })).toHaveText(agentText)
  await expect(reopened.locator('[data-block-id]', { hasText: 'Draft copy for the linen range' })).toHaveText(`Draft copy for the linen range${typed}`)
})
