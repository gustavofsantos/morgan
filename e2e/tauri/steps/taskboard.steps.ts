import { Then, When } from '@wdio/cucumber-framework'
import { browser } from '@wdio/globals'

import { columnOf } from '../support/morgan.ts'
import { boardAddress } from '../support/scenario.ts'
import { card, column, titlesIn } from '../support/screen.ts'
import { settles } from '../support/settles.ts'

/**
 * Dragging is done with real pointer input (WebDriver actions): press on the card, move past the 4 px that
 * tell a drag from a click, move to the target in steps, let go. The app sees the same events as from a mouse.
 */

type Target = { origin: WebdriverIO.Element; x?: number; y?: number }

async function drag(title: string, to: Target) {
  const from = await card(title).$('button.task')
  await from.waitForDisplayed()
  await browser
    .action('pointer', { parameters: { pointerType: 'mouse' } })
    .move({ origin: from })
    .down({ button: 0 })
    .move({ origin: from, x: 0, y: 12, duration: 100 })
    .move({ ...to, duration: 400 })
    .pause(150)
    .up({ button: 0 })
    .perform()
}

const list = (titles: string) => titles.split(',').map((title) => title.trim())

When('eu arrasto o cartão {string} para a coluna {string}', async (title: string, name: string) => {
  const target = await column(name)
  await target.waitForDisplayed()
  await drag(title, { origin: target })
})

When('eu arrasto o cartão {string} para cima do cartão {string}', async (title: string, other: string) => {
  const target = await card(other).$('button.task')
  const { height } = await target.getSize()
  // The upper half of a card puts the dragged one before it.
  await drag(title, { origin: target, y: -Math.round(height / 4) })
})

When('eu arrasto o cartão {string} e solto no mesmo lugar', async (title: string) => {
  await drag(title, { origin: await card(title).$('button.task') })
})

Then('a coluna {string} mostra {string}', async (name: string, titles: string) => {
  await settles(() => titlesIn(name), list(titles))
})

Then('o Morgan guarda a coluna {string} com {string}', async (name: string, titles: string) => {
  await settles(() => columnOf(boardAddress(), name), list(titles))
})
