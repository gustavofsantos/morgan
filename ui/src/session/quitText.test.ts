import { describe, expect, it } from 'vitest'
import { quitText } from './quitText'

const claude = { id: 't1', title: 'storefront', program: 'claude' }
const vim = { id: 't2', title: 'checkout', program: 'vim' }

describe('the quit question', () => {
  it('names the sessions it interrupts', () => {
    expect(quitText({ runs: 1, terminals: [] })).toEqual({
      title: 'A session is running',
      body: 'A session is still working. Quitting stops it and marks it Interrupted; you can resume a session when you open Morgan again. Nothing resumes by itself.',
      action: 'Quit and interrupt',
    })
    expect(quitText({ runs: 3, terminals: [] }).body).toMatch(/^3 sessions are still working\. Quitting stops them and marks them/)
  })

  it('names the terminal programs it stops', () => {
    expect(quitText({ runs: 0, terminals: [claude] })).toEqual({
      title: 'A program is running in a terminal',
      body: 'Quitting stops it. The terminal keeps its last screen, and Restart starts a new shell.',
      action: 'Quit and stop',
    })
    expect(quitText({ runs: 0, terminals: [claude, vim] }).title).toBe('2 programs are running in terminals')
  })

  it('names both when both run', () => {
    const text = quitText({ runs: 2, terminals: [claude, vim] })
    expect(text.title).toBe('Morgan is still working')
    expect(text.body).toContain('2 sessions are still working')
    expect(text.body).toContain('It also stops the terminal programs below. Each terminal keeps its last screen')
    expect(quitText({ runs: 1, terminals: [claude] }).body).toContain('It also stops the terminal program below. The terminal keeps')
    expect(text.action).toBe('Quit and stop all')
  })
})
