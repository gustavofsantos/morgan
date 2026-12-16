import { Then, When } from '@wdio/cucumber-framework'
import { clipboard } from '../support/clipboard.ts'
import { noteAddress } from '../support/scenario.ts'
import { item, menuItem } from '../support/screen.ts'
import { settles } from '../support/settles.ts'

When('eu clico com o botão direito em {string}', async (title: string) => {
  const target = await item(title)
  await target.waitForDisplayed()
  await target.click({ button: 'right' })
})

When('escolho {string}', async (name: string) => {
  const choice = menuItem(name)
  await choice.waitForClickable()
  await choice.click()
})

Then('a área de transferência tem o endereço de {string}', async (title: string) => {
  await settles(clipboard, noteAddress(title))
})
