import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { browser } from '@wdio/globals'

/**
 * Pictures of the window, to look at what a scenario saw. They are taken only when MORGAN_E2E_SHOTS names
 * a folder (`MORGAN_E2E_SHOTS=shots make app-test`), and always for a scenario that failed, in `shots/`.
 */

const folder = () => process.env.MORGAN_E2E_SHOTS

const slug = (name: string) =>
  name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

async function save(where: string, name: string) {
  mkdirSync(where, { recursive: true })
  await browser.saveScreenshot(join(where, `${slug(name)}.png`))
}

/** A picture now, named after what it shows, when pictures were asked for. */
export async function shot(name: string) {
  const where = folder()
  if (where != null) await save(where, name)
}

/** The window at the end of a scenario: always when it failed, else only when pictures were asked for. */
export async function shotAfter(name: string, failed: boolean) {
  const where = folder() ?? (failed ? 'shots' : null)
  if (where != null) await save(where, `${name}${failed ? '-falhou' : ''}`)
}
