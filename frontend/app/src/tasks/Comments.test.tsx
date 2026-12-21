import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { content, open, task } from './kit'

afterEach(() => {
  cleanup()
  globalThis.history.replaceState(null, '', '/')
})

const page = () => screen.getByRole('dialog', { name: /^[A-Z]+-\d+ / })
const comments = () => within(page()).getByRole('region', { name: 'Comments' })
const bodies = () => within(comments()).queryAllByRole('listitem').map((item) => item.querySelector('.comment-body')?.textContent ?? '')

describe('Comments on a task', () => {
  it('leaves a comment with ⌘Enter, edits it and deletes it with Undo', async () => {
    const { client, tasks } = await open(async (c, board) => { await task(c, board.id, { title: 'Checkout' }) })
    fireEvent.click(await screen.findByRole('button', { name: 'TAR-1 Checkout' }))
    const box = within(comments()).getByRole('textbox', { name: 'New comment' })
    fireEvent.change(box, { target: { value: 'Look at **the total**' } })
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(bodies()).toEqual(['Look at the total']))
    expect(box).toHaveProperty('value', '')
    expect(within(comments()).getByText('the total').tagName).toBe('STRONG')
    expect(within(comments()).getByRole('heading', { name: 'Comments · 1' })).toBeTruthy()

    fireEvent.click(within(comments()).getByRole('button', { name: 'Edit comment' }))
    const edit = within(comments()).getByRole('textbox', { name: 'Edit comment' })
    expect(edit).toHaveProperty('value', 'Look at **the total**')
    fireEvent.change(edit, { target: { value: 'The total is right' } })
    fireEvent.click(within(comments()).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(bodies()).toEqual(['The total is right']))
    expect(within(comments()).getByText(/edited/)).toBeTruthy()

    fireEvent.click(within(comments()).getByRole('button', { name: 'Delete comment' }))
    await waitFor(() => expect(bodies()).toEqual([]))
    expect(screen.getByRole('status').textContent).toContain('Comment deleted')
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect((await content(client, tasks.id)).tasks[0].comments).toHaveLength(1))
  })

  it('shows an agent\'s comment with its name, which the person may delete but not edit', async () => {
    const { client, tasks } = await open(async (c, board) => {
      const made = await task(c, board.id, { title: 'Checkout' })
      await c.asAgent('Claude', { cmd: 'addComment', args: { task: made.id, body: 'Found the bug in `total()`' } })
    })
    fireEvent.click(await screen.findByRole('button', { name: 'TAR-1 Checkout' }))
    const theirs = within(comments()).getByRole('listitem', { name: 'Claude\'s comment' })
    expect(within(theirs).getByText('total()')).toBeTruthy()
    expect(within(theirs).queryByRole('button', { name: 'Edit comment' })).toBeNull()
    // A comment an agent leaves while the page is open shows when the board says it changed.
    const made = (await content(client, tasks.id)).tasks[0]
    await act(async () => { await client.asAgent('Gemini', { cmd: 'addComment', args: { task: made.id, body: 'Agreed' } }) })
    await waitFor(() => expect(bodies()).toEqual(['Found the bug in total()', 'Agreed']))
  })

  it('writes nothing for an empty comment', async () => {
    const { client, tasks } = await open(async (c, board) => { await task(c, board.id, { title: 'Checkout' }) })
    fireEvent.click(await screen.findByRole('button', { name: 'TAR-1 Checkout' }))
    expect(within(comments()).getByRole('button', { name: 'Comment' })).toHaveProperty('disabled', true)
    fireEvent.keyDown(within(comments()).getByRole('textbox', { name: 'New comment' }), { key: 'Enter', metaKey: true })
    expect((await content(client, tasks.id)).tasks[0].comments).toEqual([])
  })
})
