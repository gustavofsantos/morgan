import type { DataTable } from '@wdio/cucumber-framework'
import { Then, When } from '@wdio/cucumber-framework'
import { $, browser } from '@wdio/globals'

import { call, noteOf, withToken } from '../support/morgan.ts'
import { boardAddress, noteAddress } from '../support/scenario.ts'
import { item } from '../support/screen.ts'
import { settles } from '../support/settles.ts'

// Addenda: short records an agent (or the person) adds under a note or a card (docs/design.md, "Adendos").

/** The note or the card, with the sheets or the stack under it. */
const holder = async (title: string) => item(title)
const stack = () => $('[role="group"][aria-label="Adendos"]')
const strip = (text: string) => $(`//li[contains(@class,'addendum')][.//p[contains(normalize-space(.), "${text}")]]`)

When('um agente adicionou à nota {string} os adendos:', async (title: string, table: DataTable) => {
  const note = noteAddress(title)
  await withToken(boardAddress(), async (token) => {
    for (const row of table.hashes()) await call('note_add_addendum', { token, note, text: row.adendo ?? '' })
  })
})

When('eu abro os adendos de {string}', async (title: string) => {
  const sheets = (await holder(title)).$('button.addenda-sheets')
  await sheets.waitForDisplayed()
  await sheets.click()
  await stack().waitForDisplayed()
})

When('eu adiciono o adendo {string}', async (text: string) => {
  await stack().$('button=+ Adicionar adendo').click()
  const field = $('textarea[aria-label="Texto do adendo"]')
  await field.waitForDisplayed()
  await field.addValue(text)
  await browser.keys('Enter')
})

When('eu apago o adendo {string}', async (text: string) => {
  const target = strip(text)
  await target.moveTo()
  await target.$('button=Apagar').click()
})

When('eu recolho os adendos', async () => {
  await stack().$('button=Recolher').click()
  await stack().waitForExist({ reverse: true })
})

Then('{string} mostra {int} folha(s) por trás', async (title: string, count: number) => {
  const sheets = (await holder(title)).$$('button.addenda-sheets .addenda-sheet')
  await browser.waitUntil(async () => (await sheets.length) === count, {
    timeoutMsg: `"${title}" não mostra ${count} folha(s)`,
  })
})

Then('as folhas ficam debaixo de {string}, cada uma mais estreita', async (title: string) => {
  const box = await holder(title)
  await box.$('button.addenda-sheets').waitForDisplayed()
  // On the taskboard the holder wraps the card and its sheets; the card is its button.
  const { edge, sheets } = await browser.execute((element) => {
    const own = element.querySelector(':scope > button.task') ?? element
    const rect = (each: Element) => { const { x, y, width, height } = each.getBoundingClientRect(); return { x, y, width, height } }
    return { edge: rect(own), sheets: [...element.querySelectorAll('button.addenda-sheets .addenda-sheet')].map(rect) }
  }, box as unknown as HTMLElement)
  for (const [depth, sheet] of sheets.entries()) {
    const inset = (depth + 1) * 6
    const expected = { x: edge.x + inset, width: edge.width - 2 * inset, y: edge.y + edge.height + depth * 7 }
    const off = ['x', 'width', 'y'].some((key) => Math.abs(sheet[key as 'x'] - expected[key as 'x']) > 1)
    if (off) throw new Error(`a folha ${depth + 1} de "${title}" está em ${JSON.stringify(sheet)}; esperava ${JSON.stringify(expected)}`)
  }
})

Then('os adendos mostram {string}', async (text: string) => {
  await strip(text).waitForDisplayed({ timeoutMsg: `nenhum adendo "${text}" aberto` })
})

Then('os adendos não mostram {string}', async (text: string) => {
  await strip(text).waitForExist({ reverse: true, timeoutMsg: `o adendo "${text}" ainda está aberto` })
})

Then('o Morgan guarda os adendos de {string}: {string}', async (title: string, texts: string) => {
  const expected = texts === '' ? [] : texts.split(',').map((each) => each.trim())
  await settles(async () => (await noteOf(boardAddress(), title))?.addenda.map((each) => each.text) ?? [], expected)
})
