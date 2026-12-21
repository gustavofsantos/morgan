import { Then, When } from '@wdio/cucumber-framework'
import { $, browser, expect } from '@wdio/globals'

import { read, taskOf } from '../support/morgan.ts'
import { boardAddress } from '../support/scenario.ts'
import { button, card, column, dialog } from '../support/screen.ts'
import { settles } from '../support/settles.ts'

/** Steps of the taskboard's statuses and of a task's priority. */

const list = (names: string) => names.split(',').map((name) => name.trim())

When('eu abro os status do quadro', async () => {
  await (await button('Display')).click()
  await (await button('Statuses and key prefix…')).click()
  await dialog('Statuses').waitForDisplayed()
})

When('eu renomeio o status {string} para {string}', async (old: string, name: string) => {
  const field = dialog('Statuses').$(`input[aria-label=${JSON.stringify(`Name of ${old}`)}]`)
  await field.waitForDisplayed()
  await field.setValue(name)
  await browser.keys('Enter')
})

Then('a tela mostra a coluna {string}', async (name: string) => {
  await column(name).waitForDisplayed({ timeoutMsg: `nenhuma coluna "${name}"` })
})

Then('o Morgan guarda os status {string}', async (names: string) => {
  await settles(async () => (await read(boardAddress())).board.statuses.map((each) => each.name), list(names))
})

Then('a tarefa {string} tem a prioridade {string}', async (title: string, name: string) => {
  await expect(card(title).$(`.priority-mark[title=${JSON.stringify(name)}]`)).toBeDisplayed()
})

Then('a tarefa {string} mostra {string}', async (title: string, text: string) => {
  await expect(card(title).$('.task-foot')).toHaveText(expect.stringContaining(text))
})

Then('o Morgan guarda a tarefa {string} com a prioridade {string}', async (title: string, priority: string) => {
  await settles(async () => (await taskOf(boardAddress(), title))?.priority, priority)
})

Then('o Morgan guarda a tarefa {string} no status {string}', async (title: string, name: string) => {
  await settles(async () => {
    const { board, tasks } = await read(boardAddress())
    const task = tasks.find((each) => each.title === title)
    return board.statuses.find((status) => status.id === task?.status)?.name
  }, name)
})

Then('a página da tarefa mostra {string}', async (text: string) => {
  await expect($('.task-page')).toHaveText(expect.stringContaining(text))
})
