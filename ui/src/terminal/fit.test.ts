// Fitting the screen to the node (#187): the leftover scale per axis, and mouse points scaled back.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { axisScale, createFit, residualScale, unscaledPoint } from './fit'

describe('the leftover scale', () => {
  it('shrinks a screen that spills over, by any amount', () => {
    expect(axisScale(514, 546, 6)).toBeCloseTo(514 / 546)
    expect(axisScale(545, 546, 6)).toBeCloseTo(545 / 546)
  })

  it('leaves a gap under one cell alone: it is the grid slack, and scaling would blur', () => {
    expect(axisScale(638, 637, 7)).toBe(1)
    expect(axisScale(546, 546, 6)).toBe(1)
  })

  it('stretches a screen short by a cell or more to the edge', () => {
    expect(axisScale(580, 546, 6)).toBeCloseTo(580 / 546)
  })

  it('is 1 while a size is unknown', () => {
    expect(axisScale(0, 546, 6)).toBe(1)
    expect(axisScale(580, 0, 6)).toBe(1)
  })

  it('fits each axis on its own', () => {
    expect(residualScale({ w: 514, h: 400 }, { w: 546, h: 380 }, { w: 6, h: 19 })).toEqual({ x: 514 / 546, y: 400 / 380 })
  })

  it('maps a point back to where xterm.js laid it out', () => {
    expect(unscaledPoint({ x: 110, y: 60 }, { x: 10, y: 20 }, { x: 0.5, y: 2 })).toEqual({ x: 210, y: 40 })
  })
})

function mount(layout: { host: [number, number]; screen: [number, number] }) {
  const host = document.createElement('div')
  const root = document.createElement('div')
  const screen = document.createElement('div')
  screen.className = 'xterm-screen'
  root.append(screen)
  host.append(root)
  document.body.append(host)
  Object.defineProperties(host, { clientWidth: { value: layout.host[0] }, clientHeight: { value: layout.host[1] } })
  Object.defineProperties(screen, { offsetWidth: { value: layout.screen[0] }, offsetHeight: { value: layout.screen[1] } })
  screen.getBoundingClientRect = () => new DOMRect(100, 50, layout.screen[0], layout.screen[1])
  return { host, root, screen }
}

describe('fitting a mounted screen', () => {
  afterEach(() => {
    document.body.replaceChildren()
    vi.unstubAllGlobals()
  })
  const frames = () => {
    const queue: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => queue.push(callback))
    vi.stubGlobal('cancelAnimationFrame', () => queue.splice(0))
    return () => queue.splice(0).forEach((callback) => callback(0))
  }

  it('scales on the next frame, once however often it is asked', () => {
    const flush = frames()
    const { host, root } = mount({ host: [514, 400], screen: [546, 400] })
    const fit = createFit(host, () => root, () => ({ cols: 91, rows: 20 }))
    fit.schedule()
    fit.schedule()
    expect(root.style.transform).toBe('')
    flush()
    expect(fit.scale()).toEqual({ x: 514 / 546, y: 1 })
    expect(root.style.transform).toBe(`scale(${514 / 546}, 1)`)
    expect(root.style.transformOrigin).toMatch(/^0(px)? 0(px)?/)
    fit.dispose()
  })

  it('clears the scale when the screen fits again', () => {
    const flush = frames()
    const { host, root } = mount({ host: [638, 400], screen: [637, 400] })
    const fit = createFit(host, () => root, () => ({ cols: 91, rows: 20 }))
    fit.schedule()
    flush()
    expect(root.style.transform).toBe('')
    fit.dispose()
  })

  it('scales mouse points over the screen, and during a drag that left it, back to the layout', () => {
    const flush = frames()
    const { host, root, screen } = mount({ host: [500, 400], screen: [1000, 400] })
    const fit = createFit(host, () => root, () => ({ cols: 100, rows: 20 }))
    fit.schedule()
    flush()
    const seen: number[] = []
    const record = (event: MouseEvent) => seen.push(event.clientX)
    document.addEventListener('mousedown', record)
    document.addEventListener('mousemove', record)
    screen.dispatchEvent(new MouseEvent('mousedown', { clientX: 150, bubbles: true }))
    document.body.dispatchEvent(new MouseEvent('mousemove', { clientX: 200, bubbles: true }))
    document.body.dispatchEvent(new MouseEvent('mouseup', { clientX: 200, bubbles: true }))
    document.body.dispatchEvent(new MouseEvent('mousemove', { clientX: 200, bubbles: true }))
    expect(seen).toEqual([200, 300, 200])
    fit.dispose()
    screen.dispatchEvent(new MouseEvent('mousedown', { clientX: 150, bubbles: true }))
    expect(seen.at(-1)).toBe(150)
  })

  it('does nothing before xterm.js has opened', () => {
    const flush = frames()
    const host = document.createElement('div')
    const fit = createFit(host, () => undefined, () => ({ cols: 80, rows: 24 }))
    fit.schedule()
    flush()
    document.body.dispatchEvent(new MouseEvent('mousedown', { clientX: 5, bubbles: true }))
    expect(fit.scale()).toEqual({ x: 1, y: 1 })
    fit.schedule()
    fit.dispose()
  })
})
