import { Then, When } from '@wdio/cucumber-framework'
import { $, browser, expect } from '@wdio/globals'

import { chord } from '../support/keys.ts'
import { button, dialog, toast } from '../support/screen.ts'
import { settles } from '../support/settles.ts'
import { shot } from '../support/shots.ts'

/** Steps any screen uses: buttons by name, keys, the notice at the bottom, pictures. */

When('eu clico em {string}', async (name: string) => {
  let target: WebdriverIO.Element | null = null
  await browser.waitUntil(async () => {
    target = await button(name).catch(() => null)
    return target != null
  }, { timeoutMsg: `nenhum botão "${name}" na tela` })
  await (target as WebdriverIO.Element | null)?.click()
})

When('eu aperto {string}', async (written: string) => {
  await browser.keys(chord(written))
})

// A string is typed key by key; an array would be pressed together, as a chord.
/** Types into the field that has focus. Key by key, WebKit's driver drops a letter typed twice in a row. */
async function type(text: string) {
  const focused = await browser.getActiveElement()
  await $(focused as unknown as WebdriverIO.Element).addValue(text)
}

When('eu escrevo {string}', async (text: string) => {
  await type(text)
})

When('eu escrevo:', async (text: string) => {
  for (const [index, line] of text.split('\n').entries()) {
    if (index > 0) await browser.keys('Enter')
    await type(line)
  }
})

When('eu espero o aviso sumir', async () => {
  await toast().waitForExist({ reverse: true, timeout: 12_000 })
})

Then('aparece o aviso {string}', async (text: string) => {
  await settles(async () => ((await toast().isExisting()) ? (await toast().$('span').getText()) : null), text)
})

Then('aparece o aviso que começa com {string}', async (text: string) => {
  await toast().waitForDisplayed()
  await expect(toast().$('span')).toHaveText(expect.stringContaining(text))
})

When('eu desfaço pelo aviso', async () => {
  const undo = toast().$('button=Desfazer')
  await undo.waitForClickable()
  await undo.click()
})

Then('a janela {string} está aberta', async (name: string) => {
  await dialog(name).waitForDisplayed()
})

Then('a janela {string} está fechada', async (name: string) => {
  await dialog(name).waitForExist({ reverse: true })
})

Then('a janela {string} mostra {string}', async (name: string, text: string) => {
  await dialog(name).waitForDisplayed()
  await expect(dialog(name)).toHaveText(expect.stringContaining(text))
})

Then('a tela mostra {string}', async (text: string) => {
  await expect($(`//*[normalize-space(text())=${JSON.stringify(text)}]`)).toBeDisplayed()
})

When('eu tiro o print {string}', async (name: string) => {
  await browser.pause(300)
  await shot(name)
})
