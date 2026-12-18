import type { MemoryClient } from '@morgan/client'
import { createMemoryClient, Morgan } from '@morgan/client'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../App'

afterEach(() => {
  cleanup()
  globalThis.history.replaceState(null, '', '/')
})

const menu = () => within(screen.getByRole('navigation', { name: 'Menu' }))
const section = (name: RegExp | string) => within(screen.getByRole('region', { name }))

async function start(): Promise<MemoryClient> {
  const client = createMemoryClient()
  const morgan = new Morgan(client)
  await morgan.mail.createAgent({ name: 'Agent A', mailbox: 'billing-api' })
  await morgan.createBoard('Invoice lifecycle', 'whiteboard')
  render(<App client={client} />)
  fireEvent.click(await menu().findByRole('button', { name: 'Projects' }))
  await screen.findByText('Projects', { selector: '.top-title' })
  return client
}

async function newProject(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'New project' }))
  const form = await screen.findByRole('form', { name: 'New project' })
  fireEvent.change(within(form).getByLabelText('Project name'), { target: { value: name } })
  fireEvent.change(within(form).getByLabelText('Project description'), { target: { value: 'Invoicing and charging.' } })
  fireEvent.click(within(form).getByRole('button', { name: 'Create project' }))
  await screen.findByRole('heading', { name })
}

async function pickOption(label: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: label }))
  fireEvent.click(await screen.findByRole('option', { name: option }))
}

describe('projects', () => {
  it('creates a project and links a repository, an agent and a board', async () => {
    await start()
    await newProject('Billing')
    fireEvent.click(screen.getByRole('button', { name: 'Link repository' }))
    fireEvent.change(screen.getByLabelText('Repository folder'), { target: { value: '/code/billing-api' } })
    fireEvent.click(section('REPOSITORIES').getByRole('button', { name: 'Link' }))
    expect(await section('REPOSITORIES').findByText('/code/billing-api')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Link agent' }))
    await pickOption('Agent to link', '#billing-api')
    fireEvent.click(section('AGENTS AND CHANNELS').getByRole('button', { name: 'Link' }))
    expect(await section('AGENTS AND CHANNELS').findByText(/#billing-api · 0 repositories/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Link existing item' }))
    fireEvent.click(section(/LINKED ITEMS/).getByRole('button', { name: 'Link' }))
    expect(within(await screen.findByRole('region', { name: 'LINKED ITEMS · 1' })).getByText('Invoice lifecycle')).toBeTruthy()
    expect(screen.getByText('1 repo · 1 agent · 1 linked item')).toBeTruthy()
  })

  it('says a link is also in another project, and unlinks it', async () => {
    await start()
    for (const name of ['Billing', 'Platform']) {
      await newProject(name)
      fireEvent.click(screen.getByRole('button', { name: 'Link repository' }))
      fireEvent.change(screen.getByLabelText('Repository folder'), { target: { value: '/code/shared' } })
      fireEvent.click(section('REPOSITORIES').getByRole('button', { name: 'Link' }))
      await section('REPOSITORIES').findByText(/\/code\/shared/)
    }
    expect(section('REPOSITORIES').getByText('/code/shared · also in Billing')).toBeTruthy()
    fireEvent.click(section('REPOSITORIES').getByRole('button', { name: 'Unlink shared' }))
    await waitFor(() => expect(section('REPOSITORIES').queryByText(/\/code\/shared/)).toBeNull())
    expect(await screen.findByText('Unlinked')).toBeTruthy()
  })

  it('renames and archives a project, and Undo brings it back', async () => {
    await start()
    await newProject('Billing')
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    const form = await screen.findByRole('form', { name: 'Rename project' })
    fireEvent.change(within(form).getByLabelText('Project name'), { target: { value: 'Billing and charging' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }))
    await screen.findByRole('heading', { name: 'Billing and charging' })
    fireEvent.click(screen.getByRole('button', { name: 'Archive project' }))
    expect(await screen.findByText('No projects yet.')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(await screen.findByRole('heading', { name: 'Billing and charging' })).toBeTruthy()
  })

  it('opens a linked agent in its mailbox and a linked board', async () => {
    await start()
    await newProject('Billing')
    fireEvent.click(screen.getByRole('button', { name: 'Link agent' }))
    fireEvent.click(section('AGENTS AND CHANNELS').getByRole('button', { name: 'Link' }))
    fireEvent.click(await section('AGENTS AND CHANNELS').findByRole('button', { name: /^Agent A/ }))
    expect(await screen.findByText('#billing-api', { selector: '.top-title' })).toBeTruthy()
    fireEvent.click(menu().getByRole('button', { name: 'Projects' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Link existing item' }))
    fireEvent.click(section(/LINKED ITEMS/).getByRole('button', { name: 'Link' }))
    fireEvent.click(within(await screen.findByRole('region', { name: 'LINKED ITEMS · 1' })).getByRole('button', { name: /^Invoice lifecycle/ }))
    await waitFor(() => expect(screen.queryByText('Projects', { selector: '.top-title' })).toBeNull())
    expect(menu().getByRole('button', { name: /Invoice lifecycle/ }).className).toContain('on')
  })
})
