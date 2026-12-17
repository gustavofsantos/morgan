import { existsSync, rmSync } from 'node:fs'

import { After, Then, When } from '@wdio/cucumber-framework'
import { $, browser, expect } from '@wdio/globals'

import { clipboard } from '../support/clipboard.ts'
import { boards, call, columnOf, read, titleOf } from '../support/morgan.ts'
import { boardAddress, noteAddress, scenario } from '../support/scenario.ts'
import { boardOnHome, boardTitle, card, column, dialog, note, toast } from '../support/screen.ts'
import { settles } from '../support/settles.ts'

// Início, cartões, ⌘K, Configurações, agentes, Markdown and diagramas.

/** Files a scenario made outside the app's own folder, deleted after it. */
const made: string[] = []

After(() => {
  for (const path of made.splice(0)) if (existsSync(path)) rmSync(path)
})

/** A board the app made (not the scenario), so it is archived after the scenario like the others. */
async function adopt(title: string) {
  const found = (await boards()).find((board) => board.title === title)
  if (found == null) throw new Error(`o Morgan não guarda o quadro "${title}"`)
  scenario.boards.set(title, found.address)
  scenario.board = { address: found.address, title }
  return found
}

/** Hover shows some buttons: a board's Remover on Início, a diagram's Ampliar. */
When('eu passo o mouse em {string}', async (title: string) => {
  const onHome = boardOnHome(title)
  const target = (await onHome.isExisting()) ? onHome : note(title)
  await target.waitForDisplayed()
  await target.moveTo()
  const diagram = target.$('figure.md-diagram')
  if (await diagram.isExisting()) await diagram.moveTo()
})

Then('o quadro novo pede um nome', async () => {
  const field = $('input[aria-label="Nome do quadro"]')
  await field.waitForDisplayed()
  await browser.waitUntil(() => field.isFocused(), { timeoutMsg: 'o nome do quadro não está pronto para escrever' })
})

Then('o título do quadro é {string}', async (title: string) => {
  await settles(boardTitle, title)
})

Then('o Morgan guarda o {word} {string}', async (layout: string, title: string) => {
  await settles(async () => (await adopt(title)).layout, layout)
})

Then('o Início mostra o quadro {string}', async (title: string) => {
  await boardOnHome(title).waitForDisplayed({ timeoutMsg: `o Início não mostra "${title}"` })
})

Then('o Início não mostra o quadro {string}', async (title: string) => {
  await boardOnHome(title).waitForExist({ reverse: true, timeoutMsg: `o Início ainda mostra "${title}"` })
})

When('eu abro o cartão {string}', async (title: string) => {
  const target = card(title).$('button.task')
  await target.waitForClickable()
  await target.click()
  await dialog('Cartão').waitForDisplayed()
})

Then('a coluna {string} não mostra {string}', async (name: string, title: string) => {
  await card(title).waitForExist({ reverse: true, timeoutMsg: `a coluna "${name}" ainda mostra "${title}"` })
})

Then('o Morgan guarda a coluna {string} vazia', async (name: string) => {
  await settles(() => columnOf(boardAddress(), name), [])
})

Then('a coluna {string} se chama {string}', async (old: string, name: string) => {
  await column(name).waitForDisplayed({ timeoutMsg: `nenhuma coluna "${name}" no lugar de "${old}"` })
  const { board } = await read(boardAddress())
  expect(board.columns.map((each) => each.name)).toContain(name)
})

Then('a busca mostra {string}', async (text: string) => {
  const results = $('[role="listbox"][aria-label="Resultados"]')
  await browser.waitUntil(async () => (await results.getText()).includes(text), { timeoutMsg: `a busca não mostra "${text}"` })
})

Then('a área de transferência tem {string}', async (text: string) => {
  await browser.waitUntil(async () => (await clipboard()).includes(text), { timeoutMsg: `a área de transferência não tem "${text}"` })
})

When('eu apago o arquivo exportado', async () => {
  const text = await toast().$('span').getText()
  const path = text.replace(/^Quadros exportados para /, '').trim()
  made.push(path)
  if (!existsSync(path)) throw new Error(`nenhum arquivo em ${path}`)
})

When('um agente começa a mudar o quadro', async () => {
  const { token } = await call<{ token: string }>('token_acquire', { board: boardAddress() })
  scenario.token = token
})

When('o agente muda o texto de {string} para {string}', async (title: string, text: string) => {
  await call('note_update', { token: scenario.token, note: noteAddress(title), text })
})

When('o agente termina', async () => {
  await call('token_release', { token: scenario.token })
  scenario.token = null
})

Then('o quadro mostra que um agente está mudando a nota {string}', async (title: string) => {
  await note(title).$('.agent-badge').waitForDisplayed({ timeoutMsg: `a nota "${title}" não mostra o agente` })
})

Then('o Morgan guarda a nota {string} com o título {string}', async (address: string, title: string) => {
  await settles(async () => {
    const { notes } = await read(boardAddress())
    return notes.some((each) => each.address === noteAddress(address) && titleOf(each) === title)
  }, true)
})

Then('a nota {string} mostra {string} em negrito', async (title: string, text: string) => {
  await note(title).$(`strong=${text}`).waitForDisplayed()
})

Then('a nota {string} mostra uma lista com {int} itens', async (title: string, count: number) => {
  await browser.waitUntil(async () => (await note(title).$$('li').length) === count, { timeoutMsg: `a nota "${title}" não mostra ${count} itens` })
})

Then('a nota {string} desenha um diagrama', async (title: string) => {
  await note(title).$('figure.md-diagram img').waitForDisplayed({ timeout: 15_000, timeoutMsg: `a nota "${title}" não desenha o diagrama` })
})

Then('a nota {string} desenha uma equação', async (title: string) => {
  await note(title).$('.md-math:not(.pending) .katex').waitForDisplayed({ timeout: 15_000, timeoutMsg: `a nota "${title}" não desenha a equação` })
})

Then('o quadro mostra o diagrama {string}', async (title: string) => {
  await $(`section.frame[aria-label="Diagrama ${title}"]`).waitForDisplayed({ timeoutMsg: `nenhum diagrama "${title}" no quadro` })
  const { diagrams } = await read(boardAddress())
  expect(diagrams.map((each) => each.title)).toContain(title)
})

Then('o título do diagrama {string} fica fora do menu', async (title: string) => {
  const { menu, heading } = await browser.execute((name: string) => {
    const edges = (element: Element | null) => element?.getBoundingClientRect().toJSON() as DOMRect | undefined
    const frame = document.querySelector(`section.frame[aria-label="Diagrama ${name}"]`)
    return { menu: edges(document.querySelector('nav.sidebar')), heading: edges(frame?.querySelector('h2') ?? null) }
  }, title)
  if (menu == null || heading == null) throw new Error(`o menu ou o título do diagrama "${title}" não está na tela`)
  expect(heading.left).toBeGreaterThanOrEqual(menu.right)
})
