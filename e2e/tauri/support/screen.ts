import { $, $$, browser } from '@wdio/globals'

/** Where things are in the app's window, found the way a person reads them: by their visible names. */

const quoted = (text: string) => (text.includes("'") ? `"${text}"` : `'${text}'`)

export const home = () => $(`//nav[@aria-label='Menu']//button[normalize-space()='Home']`)

export const boardOnHome = (title: string) =>
  $(`//button[contains(@class,'card-open')][.//span[normalize-space()=${quoted(title)}]]`)

export const column = (name: string) => $(`section[data-column][aria-label=${JSON.stringify(name)}]`)

/** A task on the taskboard, by its title. */
export const card = (title: string) =>
  $(`//div[contains(@class,'task-wrap')][./button[contains(@class,'task')]//b[contains(@class,'task-title')][normalize-space()=${quoted(title)}]]`)

export const note = (title: string) => $(`//*[@data-note][contains(normalize-space(.), ${quoted(title)})]`)

/** A task on the taskboard, or else a note on the whiteboard, by its title. */
export async function item(title: string) {
  const onTaskboard = card(title)
  return (await onTaskboard.isExisting()) ? onTaskboard : note(title)
}

export const menuItem = (name: string) =>
  $(`//*[@role='menuitem'][normalize-space()=${quoted(name)} or starts-with(normalize-space(), ${quoted(name)})]`)

/** The titles of the tasks a status column shows, top first. WebKit's driver reads a clamped title as empty, so ask the page. */
export async function titlesIn(name: string): Promise<string[]> {
  const selector = `section[data-column][aria-label=${JSON.stringify(name)}] .task-wrap > button.task .task-title`
  return browser.execute((query) => [...document.querySelectorAll(query)].map((title) => title.textContent?.trim() ?? ''), selector)
}

/** The page of the open task. */
export const taskPage = () => $('.task-page')

/** A button by what it says, its accessible name or its title, among those on screen. */
export async function button(name: string) {
  const q = quoted(name)
  const exact = `//button[normalize-space()=${q} or @aria-label=${q} or @title=${q}] | //summary[normalize-space()=${q}]`
  // A button whose name comes first, before a description or a shortcut: "Whiteboard" + "Notas soltas…".
  const leading = `//button[starts-with(normalize-space(), ${q})]`
  for (const path of [exact, leading]) {
    for (const each of await $$(path).getElements()) if (await each.isDisplayed()) return each
  }
  throw new Error(`nenhum botão "${name}" na tela`)
}

export const wall = () => $('.board')

export const dialog = (name: string) => $(`[role=dialog][aria-label=${JSON.stringify(name)}]`)

export const toast = () => $('[role=status].toast')

export const titlePill = () => $('.title-text')

/** The title shown at the top of the open board, or the field when it is being named. */
export async function boardTitle(): Promise<string> {
  const field = $('input.title-input')
  if (await field.isExisting()) return field.getValue()
  // WebKit's driver can read a button's text as empty while it settles, so ask the page.
  return browser.execute(() => document.querySelector('.title-text')?.textContent?.trim() ?? '')
}

