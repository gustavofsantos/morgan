import { Then, When } from '@wdio/cucumber-framework'
import { $, expect } from '@wdio/globals'

import { noteOf, read } from '../support/morgan.ts'
import { boardAddress } from '../support/scenario.ts'
import { card, column, menuItem } from '../support/screen.ts'
import { settles } from '../support/settles.ts'

/** Steps of the Kanban's columns and of a card's priority. */

const list = (names: string) => names.split(',').map((name) => name.trim())

When('eu clico duas vezes no nome da coluna {string}', async (name: string) => {
  const title = column(name).$('.column-name')
  await title.waitForDisplayed()
  await title.doubleClick()
})

When('eu abro o menu da coluna {string}', async (name: string) => {
  const trigger = $(`[aria-label=${JSON.stringify(`${name} menu`)}]`)
  await trigger.waitForClickable()
  await trigger.click()
})

Then('a opção {string} está desligada', async (name: string) => {
  await expect(menuItem(name)).toHaveAttribute('aria-disabled', 'true')
})

Then('o menu explica {string}', async (text: string) => {
  await expect($('.column-menu .capt.wide')).toHaveText(text)
})

Then('a tela mostra a coluna {string}', async (name: string) => {
  await column(name).waitForDisplayed({ timeoutMsg: `nenhuma coluna "${name}"` })
})

Then('a coluna {string} está recolhida', async (name: string) => {
  await column(name).$(`button[aria-label=${JSON.stringify(`Expand ${name}`)}]`).waitForDisplayed()
})

Then('o Morgan guarda as colunas {string}', async (names: string) => {
  await settles(async () => (await read(boardAddress())).board.columns.map((each) => each.name), list(names))
})

Then('o cartão {string} mostra {string}', async (title: string, text: string) => {
  await expect(card(title).$('.task-foot')).toHaveText(expect.stringContaining(text))
})

Then('o Morgan guarda o cartão {string} com a prioridade {string}', async (title: string, priority: string) => {
  await settles(async () => (await noteOf(boardAddress(), title))?.priority, priority)
})
