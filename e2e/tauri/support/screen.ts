import { $, $$ } from '@wdio/globals'

/** Where things are in the app's window, found the way a person reads them: by their visible names. */

const quoted = (text: string) => (text.includes("'") ? `"${text}"` : `'${text}'`)

export const home = () => $(`//nav[@aria-label='Menu']//button[normalize-space()='Início']`)

export const boardOnHome = (title: string) =>
  $(`//button[contains(@class,'card-open')][.//span[normalize-space()=${quoted(title)}]]`)

export const column = (name: string) => $(`section[data-column][aria-label=${JSON.stringify(name)}]`)

export const card = (title: string) =>
  $(`//div[contains(@class,'task-wrap')][./button[contains(@class,'task')]/b[normalize-space()=${quoted(title)}]]`)

export const note = (title: string) => $(`//*[@data-note][contains(normalize-space(.), ${quoted(title)})]`)

/** A card on the taskboard, or else a note on the whiteboard, by its title. */
export async function item(title: string) {
  const onTaskboard = card(title)
  return (await onTaskboard.isExisting()) ? onTaskboard : note(title)
}

export const menuItem = (name: string) => $(`//*[@role='menuitem'][normalize-space()=${quoted(name)}]`)

/** The titles of the cards a column shows, top first. */
export async function titlesIn(name: string): Promise<string[]> {
  return $$(`section[data-column][aria-label=${JSON.stringify(name)}] .task-wrap > button.task > b`).map((title) => title.getText())
}
