import { Given, Then, When } from '@wdio/cucumber-framework'
import { $, $$, browser, expect } from '@wdio/globals'

import { button } from '../support/screen.ts'
import { settles } from '../support/settles.ts'

/** Projects: what a project links, by the sections of the open project. */

const quoted = (text: string) => JSON.stringify(text)
const section = (name: string) => $(`section.project-section[aria-label=${quoted(name)}]`)
/** What a section says, its cut lines too (WebKit's getText leaves out text an ellipsis hides). */
const textOf = async (name: string) => String(await section(name).getProperty('textContent'))
const heading = (name: string) => $(`//main[contains(@class,'project-pane')]//h1[normalize-space()=${quoted(name)}]`)

async function click(name: string) {
  await browser.waitUntil(async () => (await button(name).catch(() => null)) != null, { timeoutMsg: `nenhum botão "${name}"` })
  await (await button(name)).click()
}

async function fill(name: string, text: string) {
  const field = $(`[aria-label=${quoted(name)}]:is(input, textarea)`)
  await field.waitForDisplayed()
  await field.setValue(text)
}

/** Projects come only from the person, so the scenarios make them through the screen. */
Given('o projeto {string} com o repositório {string}', async (name: string, path: string) => {
  await click('Projects')
  await click('New project')
  await fill('Project name', name)
  await click('Create project')
  await heading(name).waitForDisplayed()
  await click('Link repository')
  await fill('Repository folder', path)
  await click('Link')
  await browser.waitUntil(async () => (await textOf('REPOSITORIES')).includes(path), { timeoutMsg: `"${path}" não foi ligado` })
})

When('eu escolho {string} em {string}', async (option: string, label: string) => {
  await $(`[aria-label=${quoted(label)}][role=combobox], button[aria-label=${quoted(label)}]`).click()
  const item = $(`//*[@role='option'][normalize-space()=${quoted(option)}]`)
  await item.waitForDisplayed()
  await item.click()
})

Then('o projeto {string} está aberto', async (name: string) => {
  await expect(heading(name)).toBeDisplayed()
})

Then('a seção {string} mostra {string}', async (name: string, text: string) => {
  await browser.waitUntil(async () => (await section(name).isExisting()) && (await textOf(name)).includes(text), {
    timeoutMsg: `a seção "${name}" não mostrou "${text}"`,
  })
})

Then('a seção {string} não mostra {string}', async (name: string, text: string) => {
  await browser.waitUntil(async () => !(await textOf(name)).includes(text), { timeoutMsg: `a seção "${name}" ainda mostra "${text}"` })
})

Then('a lista de projetos mostra {string}', async (name: string) => {
  await expect($(`//section[contains(@class,'project-list')]//button[./b[normalize-space()=${quoted(name)}]]`)).toBeDisplayed()
})

Then('a barra do quadro mostra o projeto {string}', async (name: string) => {
  await settles(async () => {
    const names: string[] = []
    for (const tag of await $$('header.topbar .project-tag')) names.push(String(await tag.getProperty('textContent')))
    return names.join(', ')
  }, name)
})
