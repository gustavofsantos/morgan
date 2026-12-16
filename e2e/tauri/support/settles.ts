import { isDeepStrictEqual } from 'node:util'

import { browser, expect } from '@wdio/globals'

/** Waits for `read` to give `expected`, then checks it, so a failure shows what was there instead. */
export async function settles<T>(read: () => T | Promise<T>, expected: T, timeout = 5_000) {
  await browser.waitUntil(async () => isDeepStrictEqual(await read(), expected), { timeout }).catch(() => undefined)
  expect(await read()).toEqual(expected)
}
