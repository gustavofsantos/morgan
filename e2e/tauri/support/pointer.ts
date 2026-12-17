import { browser } from '@wdio/globals'

/**
 * Pointer input at points of the window. The window does not scroll, so an element's place on the page is
 * its place in the viewport; moves are absolute, which WebKitWebDriver takes more reliably than moves
 * relative to the pointer.
 */

export interface Point { x: number; y: number }

/** A point of an element: its middle, or `at` (0 to 1 of its width and height). */
export async function pointOf(element: WebdriverIO.Element | ChainablePromiseElement, at: Point = { x: 0.5, y: 0.5 }): Promise<Point> {
  const target = await element
  const { x, y } = await target.getLocation()
  const { width, height } = await target.getSize()
  return { x: Math.round(x + width * at.x), y: Math.round(y + height * at.y) }
}

type ChainablePromiseElement = ReturnType<WebdriverIO.Browser['$']>

/** Presses at `from`, moves past the few pixels that tell a drag from a click, moves to `to` in steps, lets go. */
export async function drag(from: Point, to: Point) {
  const steps = 8
  let chain = browser.action('pointer', { parameters: { pointerType: 'mouse' } })
    .move({ origin: 'viewport', x: from.x, y: from.y })
    .down({ button: 0 })
    .move({ origin: 'viewport', x: from.x + 6, y: from.y + 2, duration: 40 })
  for (let step = 1; step <= steps; step++) {
    chain = chain.move({
      origin: 'viewport',
      x: Math.round(from.x + ((to.x - from.x) * step) / steps),
      y: Math.round(from.y + ((to.y - from.y) * step) / steps),
      duration: 40,
    })
  }
  await chain.pause(80).up({ button: 0 }).perform()
}

/** A click at a point, with the pointer moved there first. */
export async function clickAt(at: Point) {
  await browser.action('pointer', { parameters: { pointerType: 'mouse' } })
    .move({ origin: 'viewport', x: at.x, y: at.y }).down({ button: 0 }).up({ button: 0 }).perform()
}
