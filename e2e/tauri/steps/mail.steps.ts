import { Given, Then, When } from '@wdio/cucumber-framework'
import { $, browser, expect } from '@wdio/globals'

import { fakeAgent, parkingAgent, runsOf } from '../support/agent.ts'
import { call } from '../support/morgan.ts'
import { chord } from '../support/keys.ts'
import { button } from '../support/screen.ts'
import { settles } from '../support/settles.ts'

/** The Inbox, the mailboxes and their agents. The agent's command is a script (support/agent.ts). */

const field = (name: string) => $(`[aria-label=${JSON.stringify(name)}]:is(input, textarea)`)
const thread = (subject: string) => $(`main.mail-pane[aria-label=${JSON.stringify(subject)}]`)
const needs = () => $(`//nav[@aria-label='Menu']//button[starts-with(normalize-space(), 'Inbox')]//span[contains(@class,'count')]`)

async function fill(name: string, text: string) {
  await field(name).waitForDisplayed()
  await field(name).setValue(text)
}

async function click(name: string) {
  await browser.waitUntil(async () => (await button(name).catch(() => null)) != null, { timeoutMsg: `nenhum botão "${name}"` })
  await (await button(name)).click()
}

/** Agents only come from the person, so the scenarios make them through the screen. */
async function agentWith(name: string, mailbox: string, command: string) {
  await click('New agent')
  await fill('Name', name)
  await fill('Mailbox', mailbox)
  await click('Advanced: process command and session')
  await fill('Command', command)
  await click('Create')
  await $(`//nav[@aria-label='Menu']//button[normalize-space()=${JSON.stringify(mailbox)}]`).waitForDisplayed()
}

const makeAgent = (name: string, mailbox: string, reply: string) => agentWith(name, mailbox, fakeAgent(mailbox, reply))

interface Request { kind: string; state: string; payload: { body?: string } }

async function shows(subject: string, text: string) {
  await thread(subject).waitForDisplayed()
  await browser.waitUntil(async () => (await thread(subject).getText()).includes(text), {
    timeout: 15_000, timeoutMsg: `a conversa "${subject}" não mostrou "${text}"`,
  })
}

When('eu preencho {string} com {string}', fill)

When('eu uso como comando um agente que responde {string}', async (reply: string) => {
  await fill('Command', fakeAgent(await field('Mailbox').getValue(), reply))
})

Given('o agente {string} na caixa {string}, que responde {string}', makeAgent)

Given('o agente {string} na caixa {string}, que estaciona o comentário {string}', async (name: string, mailbox: string, comment: string) => {
  await agentWith(name, mailbox, parkingAgent(mailbox, comment))
})

Given('a conversa {string} com a caixa {string}, que começa com {string}', async (subject: string, mailbox: string, body: string) => {
  await click(mailbox)
  await click('New thread')
  await fill('Subject', subject)
  await fill('Message', body)
  await browser.keys(chord('⌘Enter'))
  await shows(subject, body)
  // Wait for the agent's answer, so nothing runs behind the scenario's back.
  await browser.waitUntil(async () => (await thread(subject).$$('article.mail-message').length) >= 2, { timeout: 15_000 })
})

When('eu abro a conversa {string}', async (subject: string) => {
  const row = $(`//button[contains(@class,'mail-row')][.//span[contains(@class,'mail-subject')][normalize-space()=${JSON.stringify(subject)}]]`)
  await row.waitForDisplayed()
  await row.click()
})

When('eu respondo {string}', async (text: string) => {
  await fill('Reply', text)
  await browser.keys(chord('⌘Enter'))
})

When('eu encaminho para {string} com a nota {string}', async (to: string, note: string) => {
  const select = $('[aria-label="Forward to"][role=combobox], button[aria-label="Forward to"]')
  await select.click()
  const option = $(`//*[@role='option'][normalize-space()=${JSON.stringify(to)}]`)
  await option.waitForDisplayed()
  await option.click()
  await fill('Note', note)
  await click('Send')
})

Then('o menu mostra a caixa {string}', async (mailbox: string) => {
  await expect($(`//nav[@aria-label='Menu']//button[normalize-space()=${JSON.stringify(mailbox)}]`)).toBeDisplayed()
})

Then('a conversa {string} mostra {string}', shows)

Then('a conversa mostra que veio de {string}', async (mailbox: string) => {
  await expect($('main.mail-pane details summary')).toHaveText(expect.stringContaining(mailbox))
})

Then('o Inbox mostra {int} conversa esperando por mim', async (count: number) => {
  await settles(async () => ((await needs().isExisting()) ? Number(await needs().getText()) : 0), count, 15_000)
})

Then('o agente da caixa {string} rodou {int} vezes, a segunda continuando a sessão', async (mailbox: string, times: number) => {
  await settles(() => runsOf(mailbox).length, times, 15_000)
  const [first, second] = runsOf(mailbox)
  expect(first).not.toContain('--resume')
  expect(second).toContain(`--resume sessao-${mailbox}`)
  expect(second).toContain('Pode seguir.')
})

Then('a conversa {string} mostra o pedido {string}', async (subject: string, what: string) => {
  const card = thread(subject).$(`section.request-card[aria-label=${JSON.stringify(`Request · ${what}`)}]`)
  await card.waitForDisplayed({ timeout: 15_000, timeoutMsg: `a conversa "${subject}" não mostrou o pedido "${what}"` })
})

Then('o Morgan guarda o pedido {string} como {string}, com o comentário {string}', async (kind: string, state: string, comment: string) => {
  const found = async () => (await call<Request[]>('request_list', { kind }))[0]
  await settles(async () => (await found())?.state, state, 15_000)
  expect((await found())?.payload.body).toBe(comment)
})

Then('o teste do comando passa, com a resposta {string}, sem criar nada', async (reply: string) => {
  const result = $('output.command-result.ok')
  await result.waitForDisplayed({ timeout: 15_000, timeoutMsg: 'o teste do comando não passou' })
  await expect(result).toHaveText(expect.stringContaining(`Answer: ${reply}`))
  const mailbox = await field('Mailbox').getValue()
  expect(runsOf(mailbox)).toHaveLength(1)
  expect(runsOf(mailbox)[0]).toContain('Test ok')
  expect(JSON.stringify(await call<unknown[]>('mailboxes_list', {}))).not.toContain(mailbox)
})
