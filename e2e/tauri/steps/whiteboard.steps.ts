import { Then, When } from '@wdio/cucumber-framework'
import { $, $$, browser, expect } from '@wdio/globals'

import { noteOf, read, titleOf } from '../support/morgan.ts'
import { boardAddress } from '../support/scenario.ts'
import { note, wall } from '../support/screen.ts'
import { clickAt, drag, pointOf } from '../support/pointer.ts'
import { settles } from '../support/settles.ts'

/** The whiteboard: notes written, coloured, moved, resized and linked with the pointer and the keyboard. */

const COLORS: Record<string, string> = {
  amarelo: 'yellow', laranja: 'orange', rosa: 'pink', roxo: 'purple', azul: 'blue', verde: 'green', grafite: 'graphite',
}

const mouse = () => browser.action('pointer', { parameters: { pointerType: 'mouse' } })

When('eu clico duas vezes na parede, {int} px abaixo do meio', async (below: number) => {
  const board = wall()
  await board.waitForDisplayed()
  await mouse().move({ origin: board, x: 0, y: below }).down().up().pause(40).down().up().perform()
  await $('textarea[aria-label="Texto da nota"]').waitForDisplayed()
})

When('eu seleciono a nota {string}', async (title: string) => {
  const target = note(title)
  await target.waitForDisplayed()
  await target.click()
})

When('eu arrasto a nota {string} {int} px para a direita e {int} px para baixo', async (title: string, dx: number, dy: number) => {
  const target = note(title)
  await target.waitForDisplayed()
  // Press near the top left, on the text, away from the corner that resizes.
  const from = await pointOf(target, { x: 0.3, y: 0.3 })
  await drag(from, { x: from.x + dx, y: from.y + dy })
})

When('eu puxo o canto da nota {string} {int} px para a direita', async (title: string, dx: number) => {
  await note(title).moveTo()
  const corner = note(title).$('.note-resize')
  await corner.waitForDisplayed()
  const from = await pointOf(corner)
  await drag(from, { x: from.x + dx, y: from.y })
})

When('eu ligo a nota {string} à nota {string}', async (from: string, to: string) => {
  await note(from).click()
  const handle = note(from).$('.note-handle.right')
  await handle.waitForExist()
  await drag(await pointOf(handle), await pointOf(note(to)))
})

When('eu seleciono a linha', async () => {
  const line = $('g[data-line]')
  await line.waitForExist()
  // The middle of a line between two notes side by side: half way along the gap.
  const { notes } = await read(boardAddress())
  const [a, b] = notes
  const left = await pointOf(note(titleOf(a ?? { text: '' })), { x: 1, y: 0.5 })
  const right = await pointOf(note(titleOf(b ?? { text: '' })), { x: 0, y: 0.5 })
  await clickAt({ x: Math.round((left.x + right.x) / 2), y: left.y })
})

Then('o quadro mostra a nota {string}', async (title: string) => {
  await note(title).waitForDisplayed({ timeoutMsg: `nenhuma nota "${title}" na tela` })
})

Then('o quadro não mostra a nota {string}', async (title: string) => {
  await note(title).waitForExist({ reverse: true, timeoutMsg: `a nota "${title}" ainda está na tela` })
})

Then('o Morgan guarda as notas {string}', async (titles: string) => {
  const expected = titles.split(',').map((each) => each.trim()).toSorted()
  await settles(async () => (await read(boardAddress())).notes.map(titleOf).toSorted(), expected)
})

Then('o Morgan não guarda nenhuma nota', async () => {
  await settles(async () => (await read(boardAddress())).notes.length, 0)
})

Then('o Morgan guarda a nota {string} com o texto:', async (title: string, text: string) => {
  await settles(async () => (await noteOf(boardAddress(), title))?.text, text)
})

Then('o Morgan guarda a nota {string} na cor {string}', async (title: string, color: string) => {
  await settles(async () => (await noteOf(boardAddress(), title))?.color, COLORS[color.toLowerCase()] ?? color)
})

Then('o Morgan guarda a nota {string} em x {int} e y {int}', async (title: string, x: number, y: number) => {
  await settles(async () => {
    const saved = await noteOf(boardAddress(), title)
    return saved == null ? null : { x: Math.round(saved.x), y: Math.round(saved.y) }
  }, { x, y })
})

Then('o Morgan guarda a nota {string} com {int} px de largura', async (title: string, w: number) => {
  await settles(async () => Math.round((await noteOf(boardAddress(), title))?.w ?? 0), w)
})

Then('o Morgan guarda uma linha de {string} para {string}', async (from: string, to: string) => {
  await settles(async () => {
    const { notes, lines } = await read(boardAddress())
    const title = (id: string) => titleOf(notes.find((each) => each.id === id) ?? { text: '?' })
    return lines.map((line) => `${title(line.from)} → ${title(line.to)}`)
  }, [`${from} → ${to}`])
})

Then('o Morgan não guarda nenhuma linha', async () => {
  await settles(async () => (await read(boardAddress())).lines.length, 0)
})

Then('o quadro mostra {int} linha(s)', async (count: number) => {
  await settles(async () => (await $$('g[data-line]').getElements()).length, count)
})

Then('a nota {string} está selecionada', async (title: string) => {
  await expect(note(title)).toHaveElementClass('selected')
})

Then('o zoom mostra {string}', async (text: string) => {
  await settles(() => $('button.zoom').getText(), text)
})
